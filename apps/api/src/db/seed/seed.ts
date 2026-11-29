import type { DataSource, EntityManager } from 'typeorm';

import { setTransactionTenant } from '../../tenancy/set-tenant.js';
import { tenantIdSchema } from '../../tenancy/tenant-id.js';
import { CorrectiveAction, Incident, Site, Tenant, User } from '../entities/index.js';
import { DEMO_TENANTS, type DemoIncident, type DemoTenant } from './demo-data.js';

export interface SeedResult {
  readonly tenant: string;
  /** False when the tenant already existed and was left untouched. */
  readonly created: boolean;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function daysFrom(base: Date, days: number): Date {
  return new Date(base.getTime() + days * DAY_MS);
}

/** `YYYY-MM-DD` in UTC. */
function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function idOf(ids: ReadonlyMap<string, string>, key: string): string {
  const id = ids.get(key);
  if (id === undefined) throw new Error(`Demo data references unknown "${key}"`);
  return id;
}

/** `INC-<year>-<nnnn>`, numbered per tenant and year in order of reporting. */
function withReferences(
  incidents: readonly DemoIncident[],
  now: Date,
): { incident: DemoIncident; reportedAt: Date; reference: string }[] {
  const counters = new Map<number, number>();
  return incidents
    .map((incident) => ({
      incident,
      // Reported two hours after it happened.
      reportedAt: new Date(daysFrom(now, -incident.occurredDaysAgo).getTime() + 2 * HOUR_MS),
    }))
    .sort((a, b) => a.reportedAt.getTime() - b.reportedAt.getTime())
    .map((entry) => {
      const year = entry.reportedAt.getUTCFullYear();
      const sequence = (counters.get(year) ?? 0) + 1;
      counters.set(year, sequence);
      return { ...entry, reference: `INC-${String(year)}-${String(sequence).padStart(4, '0')}` };
    });
}

async function insertTenant(manager: EntityManager, tenant: DemoTenant, now: Date): Promise<void> {
  await manager.insert(Tenant, { id: tenant.id, name: tenant.name, slug: tenant.slug });

  const users = await manager.insert(
    User,
    tenant.users.map((user) => ({ ...user, tenantId: tenant.id })),
  );
  const userIds = new Map(
    tenant.users.map((user, i) => [user.email, String(users.identifiers[i]?.id)]),
  );

  const sites = await manager.insert(
    Site,
    tenant.sites.map((site) => ({ ...site, tenantId: tenant.id })),
  );
  const siteIds = new Map(
    tenant.sites.map((site, i) => [site.name, String(sites.identifiers[i]?.id)]),
  );

  for (const { incident, reportedAt, reference } of withReferences(tenant.incidents, now)) {
    const closedAt =
      incident.closedAfterDays === undefined
        ? null
        : daysFrom(reportedAt, incident.closedAfterDays);
    const inserted = await manager.insert(Incident, {
      tenantId: tenant.id,
      siteId: idOf(siteIds, incident.site),
      reference,
      title: incident.title,
      description: incident.description,
      severity: incident.severity,
      status: incident.status,
      occurredAt: daysFrom(now, -incident.occurredDaysAgo),
      reportedBy: idOf(userIds, incident.reportedBy),
      assignedTo: incident.assignedTo === undefined ? null : idOf(userIds, incident.assignedTo),
      createdAt: reportedAt,
      updatedAt: closedAt ?? reportedAt,
      closedAt,
    });
    const incidentId = String(inserted.identifiers[0]?.id);

    for (const action of incident.actions ?? []) {
      await manager.insert(CorrectiveAction, {
        tenantId: tenant.id,
        incidentId,
        title: action.title,
        description: action.description ?? null,
        ownerId: action.owner === undefined ? null : idOf(userIds, action.owner),
        dueDate: isoDate(daysFrom(now, action.dueInDays)),
        status: action.status,
        createdAt: reportedAt,
        completedAt:
          action.completedAfterDays === undefined
            ? null
            : daysFrom(reportedAt, action.completedAfterDays),
      });
    }
  }
}

/**
 * Inserts the demo tenants, one transaction each, scoped with `app.tenant_id` like any other
 * write: the policies apply to the schema owner too. A tenant that already exists is left
 * untouched, so running the seed again changes nothing; `docker compose down -v` resets it.
 * A tenant whose data cannot be inserted is rolled back as a whole.
 */
export async function seedDemoData(
  dataSource: DataSource,
  now: Date = new Date(),
  tenants: readonly DemoTenant[] = DEMO_TENANTS,
): Promise<SeedResult[]> {
  const results: SeedResult[] = [];
  for (const tenant of tenants) {
    const created = await dataSource.transaction(async (manager) => {
      await setTransactionTenant(manager, tenantIdSchema.parse(tenant.id));
      if (await manager.existsBy(Tenant, { id: tenant.id })) return false;
      await insertTenant(manager, tenant, now);
      return true;
    });
    results.push({ tenant: tenant.slug, created });
  }
  return results;
}
