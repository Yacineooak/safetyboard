import type { JobsOptions } from 'bullmq';
import { z } from 'zod';

import { exportIncidentsSchema } from '../exports/exports.schemas.js';
import { tenantIdSchema } from '../tenancy/tenant-id.js';

/** BullMQ queue names. Every job that touches tenant data carries its `tenantId`. */
export const QUEUES = {
  kpi: 'kpi-aggregate',
  reminders: 'overdue-reminders',
  exports: 'export-csv',
  maintenance: 'maintenance',
  deadLetter: 'dead-letter',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** `YYYY-MM-DD` in UTC. */
export const daySchema = z.iso.date();

/** The scheduled job of a queue: list the tenants and add one job per tenant. */
export const fanOutSchema = z.strictObject({
  kind: z.literal('fan-out'),
  day: daySchema.optional(),
});

export const tenantDaySchema = z.strictObject({
  kind: z.literal('tenant'),
  tenantId: tenantIdSchema,
  day: daySchema,
});

export const reminderEmailSchema = z.strictObject({
  kind: z.literal('email'),
  tenantId: tenantIdSchema,
  ownerId: z.uuid(),
  day: daySchema,
});

export const exportJobSchema = z.strictObject({
  tenantId: tenantIdSchema,
  exportId: z.uuid(),
  /** `users.id` of the caller: the export is theirs, and they are the audit actor. */
  requestedBy: z.uuid(),
  requestId: z.string().min(1).max(128),
  filters: exportIncidentsSchema,
});
export type ExportJob = z.infer<typeof exportJobSchema>;

export const kpiJobSchema = z.discriminatedUnion('kind', [fanOutSchema, tenantDaySchema]);
export const reminderJobSchema = z.discriminatedUnion('kind', [
  fanOutSchema,
  tenantDaySchema,
  reminderEmailSchema,
]);
export const maintenanceJobSchema = z.discriminatedUnion('kind', [fanOutSchema, tenantDaySchema]);

/** What the dead-letter queue keeps of a job that exhausted its attempts. */
export interface DeadLetter {
  readonly queue: string;
  readonly name: string;
  readonly jobId: string | undefined;
  readonly data: unknown;
  readonly failedReason: string;
  readonly attemptsMade: number;
  readonly failedAt: string;
}

const DAY_S = 86_400;

/**
 * Retries with exponential backoff (2 s, 4 s, 8 s, 16 s), then the dead-letter queue. Finished
 * jobs are kept a while for inspection and then trimmed, so Redis does not grow without bound.
 */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: DAY_S, count: 1_000 },
  removeOnFail: { age: 7 * DAY_S, count: 1_000 },
};

/** Exports are kept as long as their file (a day), so their status can still be read. */
export const EXPORT_JOB_OPTIONS: JobsOptions = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 3,
  removeOnComplete: { age: DAY_S },
};

/** BullMQ reserves ':' in job ids; ids join their parts with '.'. */
export function jobId(...parts: readonly string[]): string {
  return parts.join('.');
}

/** Today in UTC. */
export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
