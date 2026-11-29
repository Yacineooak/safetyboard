import { Injectable, Scope } from '@nestjs/common';
import { canCompleteAction, canMoveAction, OPEN_ACTION_STATUSES } from '@safetyboard/shared';

import {
  AuditTrail,
  changesBetween,
  snapshotOf,
  type AuditedFields,
} from '../audit/audit-trail.js';
import type { Page, SortField } from '../common/pagination/cursor.js';
import { paginate } from '../common/pagination/keyset.js';
import { ProblemException } from '../common/problem/problem.exception.js';
import { CorrectiveAction, Incident, User } from '../db/entities/index.js';
import { missingReference, staleVersion } from '../incidents/incidents.service.js';
import { DomainEvents } from '../events/domain-events.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { CurrentActor } from '../users/current-actor.js';
import {
  todayUtc,
  toActionDto,
  type ActionDto,
  type ActionList,
  type CompleteAction,
  type CreateAction,
  type ListActionsQuery,
  type UpdateAction,
} from './actions.schemas.js';

const SORT_FIELDS: Readonly<Record<string, SortField>> = {
  due_date: { expression: 'action.due_date', kind: 'date' },
  created_at: { expression: 'action.created_at', kind: 'timestamp' },
};

const AUDITED: AuditedFields<CorrectiveAction> = {
  title: 'title',
  description: 'description',
  ownerId: 'owner_id',
  dueDate: 'due_date',
  status: 'status',
};

/** Corrective actions of one incident are returned whole, up to this many. */
export const MAX_ACTIONS_PER_INCIDENT = 200;

const closedIncident = () =>
  new ProblemException(
    'conflict',
    'The incident is closed: its corrective actions cannot change. Reopen it first.',
  );

@Injectable({ scope: Scope.REQUEST })
export class ActionsService {
  constructor(
    private readonly tenant: TenantContext,
    private readonly actor: CurrentActor,
    private readonly audit: AuditTrail,
    private readonly events: DomainEvents,
  ) {}

  async list(query: ListActionsQuery): Promise<Page<ActionDto>> {
    const builder = this.tenant.getRepository(CorrectiveAction).createQueryBuilder('action');
    if (query.status !== undefined) {
      builder.andWhere('action.status IN (:...status)', { status: query.status });
    }
    if (query.incident_id !== undefined) {
      builder.andWhere('action.incidentId = :incidentId', { incidentId: query.incident_id });
    }
    if (query.owner_id !== undefined) {
      builder.andWhere('action.ownerId = :ownerId', { ownerId: query.owner_id });
    }
    if (query.mine === true) {
      const me = await this.actor.profileOrNull();
      // Without a profile the caller owns nothing; an impossible id keeps the query simple.
      builder.andWhere('action.ownerId = :me', {
        me: me?.id ?? '00000000-0000-0000-0000-000000000000',
      });
    }
    if (query.overdue !== undefined) {
      const overdue = `(action.status IN (:...open) AND action.dueDate < :today)`;
      builder.andWhere(query.overdue ? overdue : `NOT ${overdue}`, {
        open: [...OPEN_ACTION_STATUSES],
        today: todayUtc(),
      });
    }
    const { rows, nextCursor } = await paginate(builder, {
      alias: 'action',
      sort: query.sort,
      fields: SORT_FIELDS,
      limit: query.limit,
      cursor: query.cursor,
    });
    const today = todayUtc();
    return { items: rows.map((row) => toActionDto(row, today)), next_cursor: nextCursor };
  }

  async listForIncident(incidentId: string): Promise<ActionList> {
    await this.incident(incidentId);
    const actions = await this.tenant.getRepository(CorrectiveAction).find({
      where: { incidentId },
      order: { dueDate: 'ASC', id: 'ASC' },
      take: MAX_ACTIONS_PER_INCIDENT,
    });
    const today = todayUtc();
    return { items: actions.map((action) => toActionDto(action, today)) };
  }

  async get(id: string): Promise<ActionDto> {
    return toActionDto(await this.find(id));
  }

  async create(incidentId: string, body: CreateAction): Promise<ActionDto> {
    await this.actor.get();
    // Locked until commit, so the incident cannot close while this action is being added.
    const incident = await this.incident(incidentId, true);
    if (incident.status === 'closed') throw closedIncident();
    if (body.owner_id !== undefined && body.owner_id !== null)
      await this.requireUser(body.owner_id);

    const repository = this.tenant.getRepository(CorrectiveAction);
    const action = await repository.save(
      repository.create({
        tenantId: this.tenant.tenantId,
        incidentId,
        title: body.title,
        description: body.description ?? null,
        ownerId: body.owner_id ?? null,
        dueDate: body.due_date,
        status: 'open',
        version: 1,
        completedAt: null,
      }),
    );
    await this.audit.record({
      action: 'action.created',
      entityType: 'corrective_action',
      entityId: action.id,
      diff: { created: snapshotOf(action, AUDITED) },
    });
    this.events.action(action);
    return toActionDto(action);
  }

  async update(id: string, body: UpdateAction): Promise<ActionDto> {
    await this.actor.get();
    const before = await this.find(id);
    await this.requireOpenIncident(before.incidentId);
    if (before.version !== body.version) throw staleVersion('corrective action');
    if (body.status !== undefined && body.status !== before.status) {
      if (!canMoveAction(before.status, body.status)) {
        throw new ProblemException(
          'conflict',
          `A corrective action that is ${before.status} cannot become ${body.status}.`,
        );
      }
    }
    if (body.owner_id !== undefined && body.owner_id !== null)
      await this.requireUser(body.owner_id);

    const after = Object.assign(new CorrectiveAction(), before, {
      ...(body.title === undefined ? {} : { title: body.title }),
      ...(body.description === undefined ? {} : { description: body.description }),
      ...(body.owner_id === undefined ? {} : { ownerId: body.owner_id }),
      ...(body.due_date === undefined ? {} : { dueDate: body.due_date }),
      ...(body.status === undefined ? {} : { status: body.status }),
    });
    const changes = changesBetween(before, after, AUDITED);
    if (Object.keys(changes).length === 0) return toActionDto(before);

    const saved = await this.save(after, before.version);
    await this.audit.record({
      action: 'action.updated',
      entityType: 'corrective_action',
      entityId: id,
      diff: changes,
    });
    this.events.action(saved);
    return toActionDto(saved);
  }

  async complete(id: string, body: CompleteAction): Promise<ActionDto> {
    const actor = await this.actor.get();
    const action = await this.find(id);
    if (!canCompleteAction(actor, action)) {
      throw new ProblemException('forbidden', 'Reporters may only complete actions they own.');
    }
    await this.requireOpenIncident(action.incidentId);
    if (action.version !== body.version) throw staleVersion('corrective action');
    if (!canMoveAction(action.status, 'done')) {
      throw new ProblemException('conflict', `The corrective action is already ${action.status}.`);
    }

    const saved = await this.save(
      Object.assign(new CorrectiveAction(), action, { status: 'done', completedAt: new Date() }),
      action.version,
    );
    await this.audit.record({
      action: 'action.completed',
      entityType: 'corrective_action',
      entityId: id,
      diff: { status: { from: action.status, to: 'done' } },
    });
    this.events.action(saved);
    return toActionDto(saved);
  }

  private async find(id: string): Promise<CorrectiveAction> {
    const action = await this.tenant.getRepository(CorrectiveAction).findOneBy({ id });
    if (action === null)
      throw new ProblemException('not-found', 'No corrective action with this id.');
    return action;
  }

  private async incident(id: string, lock = false): Promise<Incident> {
    const incident = await this.tenant
      .getRepository(Incident)
      .findOne({ where: { id }, ...(lock ? { lock: { mode: 'pessimistic_write' } } : {}) });
    if (incident === null) throw new ProblemException('not-found', 'No incident with this id.');
    return incident;
  }

  private async requireOpenIncident(incidentId: string): Promise<void> {
    const incident = await this.incident(incidentId);
    if (incident.status === 'closed') throw closedIncident();
  }

  private async requireUser(id: string): Promise<void> {
    if (!(await this.tenant.getRepository(User).existsBy({ id }))) {
      throw missingReference('owner_id', 'user');
    }
  }

  /** Writes the action only if its version is still the one that was read. */
  private async save(action: CorrectiveAction, readVersion: number): Promise<CorrectiveAction> {
    const result = await this.tenant
      .getRepository(CorrectiveAction)
      .createQueryBuilder()
      .update(CorrectiveAction)
      .set({
        title: action.title,
        description: action.description,
        ownerId: action.ownerId,
        dueDate: action.dueDate,
        status: action.status,
        completedAt: action.completedAt,
        version: () => 'version + 1',
      })
      .where('id = :id AND version = :version', { id: action.id, version: readVersion })
      .execute();
    if (result.affected !== 1) throw staleVersion('corrective action');
    return this.find(action.id);
  }
}
