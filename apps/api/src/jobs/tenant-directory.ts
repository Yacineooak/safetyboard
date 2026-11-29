import { Injectable } from '@nestjs/common';

import { DatabaseConnection } from '../db/database-connection.js';
import { tenantIdSchema, type TenantId } from '../tenancy/tenant-id.js';

/**
 * The ids of every tenant, for jobs that run once per tenant. Reads them through the
 * `tenant_directory()` function (migration 1795824000004), the only way the runtime role can
 * see past its own tenant, and only ever as ids.
 */
@Injectable()
export class TenantDirectory {
  constructor(private readonly connection: DatabaseConnection) {}

  async list(): Promise<TenantId[]> {
    const dataSource = await this.connection.ready();
    const rows = await dataSource.query<{ id: string }[]>('SELECT tenant_directory() AS id');
    return rows.map((row) => tenantIdSchema.parse(row.id));
  }
}
