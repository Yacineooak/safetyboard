import { Injectable, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { ExportBuilder, type BuiltExport } from '../exports/export-builder.js';
import { aggregateKpis, purgeIdempotencyKeys } from '../kpi/kpi-aggregation.js';
import { Mailer } from '../notifications/mailer.js';
import { ownersToRemind, reminderFor } from '../notifications/overdue-reminders.js';
import { TenantTransactions } from '../tenancy/tenant-transactions.js';
import { parseJobData } from './bull.js';
import { JobQueues } from './job-queues.js';
import {
  DEFAULT_JOB_OPTIONS,
  exportJobSchema,
  jobId,
  kpiJobSchema,
  maintenanceJobSchema,
  QUEUES,
  reminderJobSchema,
  utcDay,
  type QueueName,
} from './queues.js';
import { TenantDirectory } from './tenant-directory.js';

/**
 * What each queue's jobs do. Every job that touches tenant data runs in
 * `TenantTransactions.run(tenantId, ...)`, with the tenant from its own payload: the same
 * row-level security path as a request. Scheduled jobs fan out to one job per tenant, whose
 * id names the tenant and day, so a re-run or a retried fan-out never duplicates work.
 */
@Injectable()
export class JobProcessors {
  private readonly logger = new Logger(JobProcessors.name);

  constructor(
    private readonly transactions: TenantTransactions,
    private readonly directory: TenantDirectory,
    private readonly queues: JobQueues,
    private readonly mailer: Mailer,
    private readonly exportBuilder: ExportBuilder,
  ) {}

  async kpi(job: Job): Promise<unknown> {
    const data = parseJobData(kpiJobSchema, job);
    if (data.kind === 'fan-out') return this.fanOut(QUEUES.kpi, 'kpi', data.day);
    return this.transactions.run(data.tenantId, ({ manager }) =>
      aggregateKpis(manager, data.tenantId, data.day),
    );
  }

  async reminders(job: Job): Promise<unknown> {
    const data = parseJobData(reminderJobSchema, job);
    if (data.kind === 'fan-out') return this.fanOut(QUEUES.reminders, 'reminders', data.day);
    if (data.kind === 'tenant') {
      const owners = await this.transactions.run(data.tenantId, ({ manager }) =>
        ownersToRemind(manager, data.day),
      );
      // One job per owner and day: a retry resends only the reminders that failed.
      await this.queues.get(QUEUES.reminders).addBulk(
        owners.map((ownerId) => ({
          name: 'email',
          data: { kind: 'email', tenantId: data.tenantId, ownerId, day: data.day },
          opts: {
            ...DEFAULT_JOB_OPTIONS,
            jobId: jobId('reminder', data.tenantId, ownerId, data.day),
          },
        })),
      );
      return { owners: owners.length };
    }
    // Composed in the tenant transaction, sent after it: SMTP never holds a connection.
    const email = await this.transactions.run(data.tenantId, ({ manager }) =>
      reminderFor(manager, data.ownerId, data.day),
    );
    if (email === undefined) return { sent: false };
    await this.mailer.send(email);
    return { sent: true };
  }

  async exports(job: Job): Promise<BuiltExport> {
    const data = parseJobData(exportJobSchema, job);
    return this.transactions.run(data.tenantId, ({ manager }) =>
      this.exportBuilder.build(manager, data, (percent) => job.updateProgress(percent)),
    );
  }

  async maintenance(job: Job): Promise<unknown> {
    const data = parseJobData(maintenanceJobSchema, job);
    if (data.kind === 'fan-out') return this.fanOut(QUEUES.maintenance, 'maintenance', data.day);
    const purged = await this.transactions.run(data.tenantId, ({ manager }) =>
      purgeIdempotencyKeys(manager),
    );
    return { purgedIdempotencyKeys: purged };
  }

  /** One job per tenant for `day` (today by default), deduplicated by job id. */
  private async fanOut(queue: QueueName, prefix: string, day = utcDay()): Promise<unknown> {
    const tenants = await this.directory.list();
    await this.queues.get(queue).addBulk(
      tenants.map((tenantId) => ({
        name: 'tenant',
        data: { kind: 'tenant', tenantId, day },
        opts: { ...DEFAULT_JOB_OPTIONS, jobId: jobId(prefix, tenantId, day) },
      })),
    );
    this.logger.log({ queue, tenants: tenants.length, day }, 'Fanned out to every tenant');
    return { tenants: tenants.length, day };
  }
}
