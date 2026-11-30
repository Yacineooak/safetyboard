import { Injectable, Scope } from '@nestjs/common';
import {
  allowedTransitions,
  canEditIncident,
  OPEN_ACTION_STATUSES,
  ROLE_MATRIX,
  transitionDenial,
  type Actor,
} from '@safetyboard/shared';
import { In } from 'typeorm';

import {
  AuditTrail,
  changesBetween,
  snapshotOf,
  type AuditedFields,
} from '../audit/audit-trail.js';
import { idempotencyKeyOf, requestHash } from '../common/idempotency/idempotency-key.js';
import { onceForKey, type StoredResponse } from '../common/idempotency/idempotency-store.js';
import type { Page, SortField } from '../common/pagination/cursor.js';
import { paginate } from '../common/pagination/keyset.js';
import { containsPattern } from '../common/pagination/search.js';
import { ProblemException } from '../common/problem/problem.exception.js';
import { AuditLogEntry, CorrectiveAction, Incident, Site, User } from '../db/entities/index.js';
import { DomainEvents } from '../events/domain-events.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { CurrentActor } from '../users/current-actor.js';
import { nextReference } from './incident-references.js';
import {
  toIncidentDto,
  type CreateIncident,
  type IncidentDetailDto,
  type IncidentDto,
  type ListIncidentsQuery,
  type Timeline,
  type TransitionIncident,
  type UpdateIncident,
} from './incidents.schemas.js';

const SORT_FIELDS: Readonly<Record<string, SortField>> = {
  created_at: { expression: 'incident.created_at', kind: 'timestamp' },
  occurred_at: { expression: 'incident.occurred_at', kind: 'timestamp' },
  updated_at: { expression: 'incident.updated_at', kind: 'timestamp' },
  severity: {
    expression: `CASE incident.severity WHEN 'low' THEN 1 WHEN 'medium' THEN 2 WHEN 'high' THEN 3 ELSE 4 END`,
    kind: 'integer',
  },
};

const AUDITED: AuditedFields<Incident> = {
  reference: 'reference',
  title: 'title',
  description: 'description',
  severity: 'severity',
  status: 'status',
  siteId: 'site_id',
  occurredAt: 'occurred_at',
  reportedBy: 'reported_by',
  assignedTo: 'assigned_to',
};

/** At most this many audit entries are returned for one incident. */
export const MAX_TIMELINE_ENTRIES = 500;

export function staleVersion(entity: string): ProblemException {
  return new ProblemException(
    'conflict',
    `The ${entity} was changed by someone else. Reload it and apply your change again.`,
  );
}

export function missingReference(field: string, what: string): ProblemException {
  return new ProblemException('unprocessable-content', `No ${what} with this id in your tenant.`, {
    errors: [{ detail: `No ${what} with this id.`, pointer: `#/${field}`, location: 'body' }],
  });
}

/** Whether a role grants `incident:edit` without conditions (managers and admins). */
function editsAnyIncident(actor: Actor): boolean {
  return actor.roles.some((role) => ROLE_MATRIX['incident:edit'][role] === true);
}

@Injectable({ scope: Scope.REQUEST })
export class IncidentsService {
  constructor(
    private readonly tenant: TenantContext,
    private readonly actor: CurrentActor,
    private readonly audit: AuditTrail,
    private readonly events: DomainEvents,
  ) {}

  async list(query: ListIncidentsQuery): Promise<Page<IncidentDto>> {
    const builder = this.tenant.getRepository(Incident).createQueryBuilder('incident');
    if (query.status !== undefined) {
      builder.andWhere('incident.status IN (:...status)', { status: query.status });
    }
    if (query.severity !== undefined) {
      builder.andWhere('incident.severity IN (:...severity)', { severity: query.severity });
    }
    if (query.site_id !== undefined) {
      builder.andWhere('incident.siteId = :siteId', { siteId: query.site_id });
    }
    if (query.reported_by !== undefined) {
      builder.andWhere('incident.reportedBy = :reportedBy', { reportedBy: query.reported_by });
    }
    if (query.assigned_to !== undefined) {
      builder.andWhere('incident.assignedTo = :assignedTo', { assignedTo: query.assigned_to });
    }
    if (query.q !== undefined) {
      builder.andWhere('(incident.title ILIKE :q OR incident.reference ILIKE :q)', {
        q: containsPattern(query.q),
      });
    }
    if (query.occurred_after !== undefined) {
      builder.andWhere('incident.occurredAt >= :after', { after: query.occurred_after });
    }
    if (query.occurred_before !== undefined) {
      builder.andWhere('incident.occurredAt < :before', { before: query.occurred_before });
    }
    const { rows, nextCursor } = await paginate(builder, {
      alias: 'incident',
      sort: query.sort,
      fields: SORT_FIELDS,
      limit: query.limit,
      cursor: query.cursor,
    });
    return { items: rows.map(toIncidentDto), next_cursor: nextCursor };
  }

  async get(id: string): Promise<IncidentDetailDto> {
    return this.detail(await this.find(id));
  }

  async create(
    body: CreateIncident,
    idempotencyHeader: string | string[] | undefined,
  ): Promise<StoredResponse<IncidentDto> & { readonly replayed: boolean }> {
    const actor = await this.actor.get();
    const key = idempotencyKeyOf(idempotencyHeader);
    const create = async (): Promise<StoredResponse<IncidentDto>> => {
      await this.requireSite(body.site_id);
      const repository = this.tenant.getRepository(Incident);
      const incident = await repository.save(
        repository.create({
          tenantId: this.tenant.tenantId,
          siteId: body.site_id,
          reference: await nextReference(this.tenant.manager, this.tenant.tenantId),
          title: body.title,
          description: body.description,
          severity: body.severity,
          status: 'reported',
          occurredAt: new Date(body.occurred_at),
          reportedBy: actor.userId,
          assignedTo: null,
          version: 1,
          closedAt: null,
        }),
      );
      await this.audit.record({
        action: 'incident.created',
        entityType: 'incident',
        entityId: incident.id,
        diff: { created: snapshotOf(incident, AUDITED) },
      });
      this.events.incident('incident.created', incident);
      return { status: 201, body: toIncidentDto(incident) };
    };

    if (key === undefined) return { ...(await create()), replayed: false };
    return onceForKey(
      this.tenant.manager,
      { tenantId: this.tenant.tenantId, key, hash: requestHash(actor.userId, body) },
      create,
    );
  }

  async update(id: string, body: UpdateIncident): Promise<IncidentDto> {
    const actor = await this.actor.get();
    const before = await this.find(id, true);
    if (!canEditIncident(actor, before)) {
      throw new ProblemException(
        'forbidden',
        'Reporters may only edit their own incidents, and only until investigation starts.',
      );
    }
    if (body.assigned_to !== undefined && !editsAnyIncident(actor)) {
      throw new ProblemException('forbidden', 'Only managers and admins assign incidents.');
    }
    if (before.status === 'closed') {
      throw new ProblemException(
        'conflict',
        'A closed incident cannot be changed. Reopen it first.',
      );
    }
    if (before.version !== body.version) throw staleVersion('incident');
    if (body.site_id !== undefined) await this.requireSite(body.site_id);
    if (body.assigned_to !== undefined && body.assigned_to !== null) {
      await this.requireUser(body.assigned_to, 'assigned_to');
    }

    const after = Object.assign(new Incident(), before, {
      ...(body.site_id === undefined ? {} : { siteId: body.site_id }),
      ...(body.title === undefined ? {} : { title: body.title }),
      ...(body.description === undefined ? {} : { description: body.description }),
      ...(body.severity === undefined ? {} : { severity: body.severity }),
      ...(body.occurred_at === undefined ? {} : { occurredAt: new Date(body.occurred_at) }),
      ...(body.assigned_to === undefined ? {} : { assignedTo: body.assigned_to }),
    });
    const changes = changesBetween(before, after, AUDITED);
    if (Object.keys(changes).length === 0) return toIncidentDto(before);

    const saved = await this.save(after, before.version);
    await this.audit.record({
      action: 'incident.updated',
      entityType: 'incident',
      entityId: id,
      diff: changes,
    });
    this.events.incident('incident.updated', saved);
    return toIncidentDto(saved);
  }

  async transition(id: string, body: TransitionIncident): Promise<IncidentDetailDto> {
    const actor = await this.actor.get();
    // Locked until commit: a corrective action cannot be added while the incident closes.
    const incident = await this.find(id, true);
    if (incident.version !== body.version) throw staleVersion('incident');

    const subject = {
      status: incident.status,
      reportedBy: incident.reportedBy,
      openActions: await this.openActions(id),
    };
    const denial = transitionDenial(actor, subject, body.to);
    if (denial === 'forbidden') {
      throw new ProblemException('forbidden', 'Your roles do not allow this transition.');
    }
    if (denial !== undefined) {
      throw new ProblemException(
        'invalid-transition',
        denial === 'open-actions'
          ? `${String(subject.openActions)} corrective action(s) are still open: complete or cancel them before closing.`
          : `An incident that is ${incident.status} cannot move to ${body.to}.`,
        { allowed_transitions: allowedTransitions(actor, subject) },
      );
    }

    const after = Object.assign(new Incident(), incident, {
      status: body.to,
      closedAt: body.to === 'closed' ? new Date() : null,
    });
    const saved = await this.save(after, incident.version);
    await this.audit.record({
      action: 'incident.transitioned',
      entityType: 'incident',
      entityId: id,
      diff: { status: { from: incident.status, to: body.to } },
    });
    this.events.incident('incident.updated', saved);
    return this.detail(saved);
  }

  async timeline(id: string): Promise<Timeline> {
    await this.find(id);
    const entries = await this.tenant
      .getRepository(AuditLogEntry)
      .createQueryBuilder('entry')
      .leftJoinAndMapOne('entry.actor', User, 'actor', 'actor.id = entry.actorId')
      .where(
        `(entry.entityType = 'incident' AND entry.entityId = :id)
          OR (entry.entityType = 'corrective_action' AND entry.entityId IN (
            SELECT a.id FROM corrective_actions a WHERE a.incident_id = :id))
          OR (entry.entityType = 'attachment' AND entry.entityId IN (
            SELECT f.id FROM attachments f WHERE f.incident_id = :id))`,
        { id },
      )
      .orderBy('entry.createdAt', 'ASC')
      .addOrderBy('entry.id', 'ASC')
      .take(MAX_TIMELINE_ENTRIES)
      .getMany();

    return {
      items: entries.map((entry) => {
        const actor = (entry as AuditLogEntry & { actor?: User | null }).actor ?? null;
        return {
          id: entry.publicId,
          action: entry.action,
          entity_type: entry.entityType as 'incident' | 'corrective_action' | 'attachment',
          entity_id: String(entry.entityId),
          actor: actor === null ? null : { id: actor.id, display_name: actor.displayName },
          changes: entry.diff,
          created_at: entry.createdAt.toISOString(),
        };
      }),
    };
  }

  /** The incident, optionally locked for the rest of the transaction; 404 if not visible. */
  async find(id: string, lock = false): Promise<Incident> {
    const incident = await this.tenant
      .getRepository(Incident)
      .findOne({ where: { id }, ...(lock ? { lock: { mode: 'pessimistic_write' } } : {}) });
    if (incident === null) throw new ProblemException('not-found', 'No incident with this id.');
    return incident;
  }

  private async detail(incident: Incident): Promise<IncidentDetailDto> {
    const openActions = await this.openActions(incident.id);
    const actor = await this.actor.forDecisions();
    return {
      ...toIncidentDto(incident),
      open_actions: openActions,
      allowed_transitions: allowedTransitions(actor, {
        status: incident.status,
        reportedBy: incident.reportedBy,
        openActions,
      }),
    };
  }

  private openActions(incidentId: string): Promise<number> {
    return this.tenant
      .getRepository(CorrectiveAction)
      .countBy({ incidentId, status: In([...OPEN_ACTION_STATUSES]) });
  }

  /**
   * Writes the changed incident only if nobody changed it since it was read: the `version`
   * condition makes a concurrent write lose with 409 instead of overwriting the first.
   */
  private async save(incident: Incident, readVersion: number): Promise<Incident> {
    const result = await this.tenant
      .getRepository(Incident)
      .createQueryBuilder()
      .update(Incident)
      .set({
        siteId: incident.siteId,
        title: incident.title,
        description: incident.description,
        severity: incident.severity,
        status: incident.status,
        occurredAt: incident.occurredAt,
        assignedTo: incident.assignedTo,
        closedAt: incident.closedAt,
        version: () => 'version + 1',
        updatedAt: () => 'now()',
      })
      .where('id = :id AND version = :version', { id: incident.id, version: readVersion })
      .execute();
    if (result.affected !== 1) throw staleVersion('incident');
    return this.find(incident.id);
  }

  private async requireSite(id: string): Promise<void> {
    if (!(await this.tenant.getRepository(Site).existsBy({ id }))) {
      throw missingReference('site_id', 'site');
    }
  }

  private async requireUser(id: string, field: string): Promise<void> {
    if (!(await this.tenant.getRepository(User).existsBy({ id }))) {
      throw missingReference(field, 'user');
    }
  }
}
