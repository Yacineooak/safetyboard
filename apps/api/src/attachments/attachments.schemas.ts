import { z } from 'zod';

import type { Attachment } from '../db/entities/index.js';
import { ATTACHMENT_TYPES } from './file-checks.js';

export const attachmentSchema = z
  .object({
    id: z.uuid(),
    incident_id: z.uuid(),
    filename: z.string(),
    content_type: z.enum(ATTACHMENT_TYPES),
    size_bytes: z.number().int(),
    uploaded_by: z.uuid(),
    created_at: z.iso.datetime(),
  })
  .meta({ id: 'Attachment' });
export type AttachmentDto = z.infer<typeof attachmentSchema>;

export const attachmentListSchema = z
  .object({ items: z.array(attachmentSchema) })
  .meta({ id: 'AttachmentList' });
export type AttachmentList = z.infer<typeof attachmentListSchema>;

export const downloadSchema = z
  .object({
    url: z.url().meta({ description: 'Presigned GET URL; it works without other credentials.' }),
    expires_at: z.iso.datetime(),
  })
  .meta({ id: 'Download' });
export type DownloadDto = z.infer<typeof downloadSchema>;

export function toAttachmentDto(attachment: Attachment): AttachmentDto {
  return {
    id: attachment.id,
    incident_id: attachment.incidentId,
    filename: attachment.filename,
    content_type: attachment.contentType as AttachmentDto['content_type'],
    size_bytes: attachment.sizeBytes,
    uploaded_by: attachment.uploadedBy,
    created_at: attachment.createdAt.toISOString(),
  };
}
