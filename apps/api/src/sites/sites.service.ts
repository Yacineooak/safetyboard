import { Injectable, Scope } from '@nestjs/common';

import {
  AuditTrail,
  changesBetween,
  snapshotOf,
  type AuditedFields,
} from '../audit/audit-trail.js';
import type { Page, SortField } from '../common/pagination/cursor.js';
import { paginate } from '../common/pagination/keyset.js';
import { containsPattern } from '../common/pagination/search.js';
import { ProblemException } from '../common/problem/problem.exception.js';
import { Site } from '../db/entities/index.js';
import { translateViolation } from '../db/errors.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { CurrentActor } from '../users/current-actor.js';
import {
  toSiteDto,
  type CreateSite,
  type ListSitesQuery,
  type SiteDto,
  type UpdateSite,
} from './sites.schemas.js';

const SORT_FIELDS: Readonly<Record<string, SortField>> = {
  name: { expression: 'lower(site.name)', kind: 'text' },
  created_at: { expression: 'site.created_at', kind: 'timestamp' },
};

const AUDITED: AuditedFields<Site> = { name: 'name', address: 'address' };

const VIOLATIONS = {
  sites_tenant_name_key: () =>
    new ProblemException('conflict', 'A site with this name already exists.'),
  incidents_site_fk: () =>
    new ProblemException('conflict', 'The site still has incidents and cannot be deleted.'),
};

/** Sites of the request's tenant. Row-level security scopes every query. */
@Injectable({ scope: Scope.REQUEST })
export class SitesService {
  constructor(
    private readonly tenant: TenantContext,
    private readonly actor: CurrentActor,
    private readonly audit: AuditTrail,
  ) {}

  async list(query: ListSitesQuery): Promise<Page<SiteDto>> {
    const builder = this.tenant.getRepository(Site).createQueryBuilder('site');
    if (query.q !== undefined) {
      builder.andWhere(`site.name ILIKE :q`, { q: containsPattern(query.q) });
    }
    const { rows, nextCursor } = await paginate(builder, {
      alias: 'site',
      sort: query.sort,
      fields: SORT_FIELDS,
      limit: query.limit,
      cursor: query.cursor,
    });
    return { items: rows.map(toSiteDto), next_cursor: nextCursor };
  }

  async get(id: string): Promise<SiteDto> {
    return toSiteDto(await this.find(id));
  }

  async create(body: CreateSite): Promise<SiteDto> {
    // A caller without a profile in the tenant may not write anything.
    await this.actor.get();
    const repository = this.tenant.getRepository(Site);
    let site: Site;
    try {
      site = await repository.save(
        repository.create({
          tenantId: this.tenant.tenantId,
          name: body.name,
          address: body.address ?? null,
        }),
      );
    } catch (error) {
      throw translateViolation(error, VIOLATIONS);
    }
    await this.audit.record({
      action: 'site.created',
      entityType: 'site',
      entityId: site.id,
      diff: { created: snapshotOf(site, AUDITED) },
    });
    return toSiteDto(site);
  }

  async update(id: string, body: UpdateSite): Promise<SiteDto> {
    // A caller without a profile in the tenant may not write anything.
    await this.actor.get();
    const before = await this.find(id);
    const after = Object.assign(new Site(), before, {
      ...(body.name === undefined ? {} : { name: body.name }),
      ...(body.address === undefined ? {} : { address: body.address }),
    });
    const changes = changesBetween(before, after, AUDITED);
    if (Object.keys(changes).length === 0) return toSiteDto(before);

    try {
      await this.tenant
        .getRepository(Site)
        .update({ id }, { name: after.name, address: after.address });
    } catch (error) {
      throw translateViolation(error, VIOLATIONS);
    }
    await this.audit.record({
      action: 'site.updated',
      entityType: 'site',
      entityId: id,
      diff: changes,
    });
    return toSiteDto(after);
  }

  async remove(id: string): Promise<void> {
    // A caller without a profile in the tenant may not write anything.
    await this.actor.get();
    const site = await this.find(id);
    try {
      await this.tenant.getRepository(Site).delete({ id });
    } catch (error) {
      throw translateViolation(error, VIOLATIONS);
    }
    await this.audit.record({
      action: 'site.deleted',
      entityType: 'site',
      entityId: id,
      diff: { deleted: snapshotOf(site, AUDITED) },
    });
  }

  private async find(id: string): Promise<Site> {
    const site = await this.tenant.getRepository(Site).findOneBy({ id });
    if (site === null) throw new ProblemException('not-found', 'No site with this id.');
    return site;
  }
}
