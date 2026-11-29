import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { canEditIncident } from '@safetyboard/shared';

import { AuditTrail, snapshotOf, type AuditedFields } from '../audit/audit-trail.js';
import { ProblemException } from '../common/problem/problem.exception.js';
import { Attachment, Incident } from '../db/entities/index.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { RequestTransactions } from '../tenancy/request-transactions.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { CurrentActor } from '../users/current-actor.js';
import {
  toAttachmentDto,
  type AttachmentDto,
  type AttachmentList,
  type DownloadDto,
} from './attachments.schemas.js';
import { filenameFor, MAX_ATTACHMENT_BYTES, sniffContentType } from './file-checks.js';

const AUDITED: AuditedFields<Attachment> = {
  filename: 'filename',
  contentType: 'content_type',
  sizeBytes: 'size_bytes',
};

/** An attachment as uploaded: its bytes are in memory, already within the size limit. */
export interface UploadedFile {
  readonly originalname: string;
  readonly size: number;
  readonly buffer: Buffer;
}

@Injectable({ scope: Scope.REQUEST })
export class AttachmentsService {
  constructor(
    @Inject(REQUEST) private readonly request: object,
    private readonly tenant: TenantContext,
    private readonly actor: CurrentActor,
    private readonly audit: AuditTrail,
    private readonly storage: ObjectStorage,
    private readonly requests: RequestTransactions,
  ) {}

  /**
   * Validates the bytes, checks that the caller may edit the incident, stores the object and
   * records it. Runs outside the request transaction (`@OutsideTenantTransaction`): the upload
   * itself never holds a database connection, and the two short transactions around the
   * storage call do. If recording fails, the stored object is deleted again.
   */
  async upload(incidentId: string, file: UploadedFile | undefined): Promise<AttachmentDto> {
    if (file === undefined || file.size === 0) {
      throw new ProblemException('bad-request', 'Send one non-empty file in the "file" field.');
    }
    // Multer enforces the limit while receiving; this guards against a misconfigured limit.
    if (file.size > MAX_ATTACHMENT_BYTES) throw new ProblemException('payload-too-large');
    const contentType = sniffContentType(file.buffer);
    if (contentType === undefined) {
      throw new ProblemException(
        'unsupported-media-type',
        'Only PNG, JPEG and PDF files are accepted (judged by their content, not their name).',
      );
    }
    const filename = filenameFor(file.originalname, contentType);
    if (filename === undefined) {
      throw new ProblemException(
        'unsupported-media-type',
        "The file name's extension does not match its content.",
      );
    }

    const tenantId = await this.requests.run(this.request, async () => {
      await this.editableIncident(incidentId, false);
      return this.tenant.tenantId;
    });

    const objectKey = `${tenantId}/incidents/${incidentId}/${randomUUID()}`;
    await this.storage.put(this.storage.attachmentsBucket, objectKey, file.buffer, contentType);

    try {
      return await this.requests.run(this.request, async () => {
        // Locked and checked again: the incident may have closed while the file was stored.
        await this.editableIncident(incidentId, true);
        const actor = await this.actor.get();
        const repository = this.tenant.getRepository(Attachment);
        const attachment = await repository.save(
          repository.create({
            tenantId,
            incidentId,
            objectKey,
            filename,
            contentType,
            sizeBytes: file.size,
            uploadedBy: actor.userId,
          }),
        );
        await this.audit.record({
          action: 'attachment.created',
          entityType: 'attachment',
          entityId: attachment.id,
          diff: { created: snapshotOf(attachment, AUDITED), incident_id: incidentId },
        });
        return toAttachmentDto(attachment);
      });
    } catch (error) {
      await this.storage.deleteQuietly(this.storage.attachmentsBucket, objectKey);
      throw error;
    }
  }

  async list(incidentId: string): Promise<AttachmentList> {
    await this.incident(incidentId, false);
    const attachments = await this.tenant
      .getRepository(Attachment)
      .find({ where: { incidentId }, order: { createdAt: 'ASC', id: 'ASC' } });
    return { items: attachments.map(toAttachmentDto) };
  }

  /** A short-lived download URL, issued only after the row was found in the caller's tenant. */
  async download(id: string): Promise<DownloadDto> {
    const attachment = await this.tenant.getRepository(Attachment).findOneBy({ id });
    if (attachment === null) throw new ProblemException('not-found', 'No attachment with this id.');
    const download = await this.storage.presignDownload(
      this.storage.attachmentsBucket,
      attachment.objectKey,
      {
        filename: attachment.filename,
        contentType: attachment.contentType,
        ttlSeconds: this.storage.attachmentUrlTtlSeconds,
      },
    );
    return { url: download.url, expires_at: download.expiresAt.toISOString() };
  }

  private async incident(id: string, lock: boolean): Promise<Incident> {
    const incident = await this.tenant
      .getRepository(Incident)
      .findOne({ where: { id }, ...(lock ? { lock: { mode: 'pessimistic_write' } } : {}) });
    if (incident === null) throw new ProblemException('not-found', 'No incident with this id.');
    return incident;
  }

  /** Attaching evidence is editing the incident: the same rule, and not once it is closed. */
  private async editableIncident(id: string, lock: boolean): Promise<void> {
    const actor = await this.actor.get();
    const incident = await this.incident(id, lock);
    if (!canEditIncident(actor, incident)) {
      throw new ProblemException(
        'forbidden',
        'Reporters may only attach files to their own incidents, until investigation starts.',
      );
    }
    if (incident.status === 'closed') {
      throw new ProblemException(
        'conflict',
        'A closed incident cannot be changed. Reopen it first.',
      );
    }
  }
}
