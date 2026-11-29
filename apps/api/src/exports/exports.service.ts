import type { IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import type { Job } from 'bullmq';

import { AuditTrail } from '../audit/audit-trail.js';
import { requestIdOf } from '../common/http/request-id.js';
import { ProblemException } from '../common/problem/problem.exception.js';
import { JobQueues } from '../jobs/job-queues.js';
import { EXPORT_JOB_OPTIONS, QUEUES, type ExportJob } from '../jobs/queues.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { CurrentActor } from '../users/current-actor.js';
import { EXPORT_CONTENT_TYPE, type BuiltExport } from './export-builder.js';
import type { ExportIncidents, ExportStatusDto } from './exports.schemas.js';

const STATE: Readonly<Record<string, ExportStatusDto['status']>> = {
  waiting: 'queued',
  delayed: 'queued',
  prioritized: 'queued',
  'waiting-children': 'queued',
  active: 'running',
  completed: 'completed',
  failed: 'failed',
};

const notFound = () => new ProblemException('not-found', 'No export with this id.');

const unavailable = (cause: unknown) =>
  new ProblemException(
    'service-unavailable',
    'Exports are temporarily unavailable.',
    {},
    { cause },
  );

/**
 * Exports run in the worker (`export-csv` queue). The API records the request, enqueues it
 * and reports its status; the file's URL is presigned afresh on each read, after checking that
 * the export belongs to the caller in their tenant.
 */
@Injectable({ scope: Scope.REQUEST })
export class ExportsService {
  constructor(
    @Inject(REQUEST) private readonly request: IncomingMessage,
    private readonly tenant: TenantContext,
    private readonly actor: CurrentActor,
    private readonly audit: AuditTrail,
    private readonly queues: JobQueues,
    private readonly storage: ObjectStorage,
  ) {}

  async start(filters: ExportIncidents): Promise<ExportStatusDto> {
    const actor = await this.actor.get();
    const exportId = randomUUID();
    const job: ExportJob = {
      tenantId: this.tenant.tenantId,
      exportId,
      requestedBy: actor.userId,
      requestId: requestIdOf(this.request),
      filters,
    };
    await this.audit.record({
      action: 'export.requested',
      entityType: 'export',
      entityId: exportId,
      diff: { kind: 'incidents', filters },
    });
    // Enqueued inside the request: if Redis refuses the job, the request fails (and its audit
    // entry rolls back) rather than answering 202 for an export that will never run. If the
    // commit fails after this, the export still runs, which is harmless.
    try {
      await this.queues
        .get(QUEUES.exports)
        .add('incidents', job, { ...EXPORT_JOB_OPTIONS, jobId: exportId });
    } catch (cause) {
      throw unavailable(cause);
    }
    return { id: exportId, status: 'queued', progress: 0 };
  }

  private async findJob(id: string): Promise<Job<ExportJob, BuiltExport> | undefined> {
    try {
      return (await this.queues.get(QUEUES.exports).getJob(id)) as
        Job<ExportJob, BuiltExport> | undefined;
    } catch (cause) {
      throw unavailable(cause);
    }
  }

  async status(id: string): Promise<ExportStatusDto> {
    const actor = await this.actor.get();
    const job = await this.findJob(id);
    // Another tenant's or another user's export is reported exactly like a missing one.
    if (job?.data.tenantId !== this.tenant.tenantId || job.data.requestedBy !== actor.userId) {
      throw notFound();
    }

    const status = STATE[await job.getState()] ?? 'queued';
    const progress = typeof job.progress === 'number' ? job.progress : 0;
    if (status !== 'completed') return { id, status, progress };

    const built = job.returnvalue;
    const download = await this.storage.presignDownload(this.storage.exportsBucket, built.key, {
      filename: built.filename,
      contentType: EXPORT_CONTENT_TYPE,
      ttlSeconds: this.storage.exportUrlTtlSeconds,
    });
    return {
      id,
      status,
      progress: 100,
      rows: built.rows,
      truncated: built.truncated,
      filename: built.filename,
      url: download.url,
      expires_at: download.expiresAt.toISOString(),
    };
  }
}
