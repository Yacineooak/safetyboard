import { INCIDENT_STATUSES, SEVERITIES } from '@safetyboard/shared';
import { z } from 'zod';

/** One export file holds at most this many incidents; the status says when more matched. */
export const MAX_EXPORT_ROWS = 10_000;

export const exportIncidentsSchema = z
  .strictObject({
    status: z.array(z.enum(INCIDENT_STATUSES)).min(1).optional(),
    severity: z.array(z.enum(SEVERITIES)).min(1).optional(),
    site_id: z.uuid().optional(),
    occurred_after: z.iso.datetime({ offset: true }).optional(),
    occurred_before: z.iso.datetime({ offset: true }).optional(),
  })
  .meta({ id: 'ExportIncidents' });
export type ExportIncidents = z.infer<typeof exportIncidentsSchema>;

export const EXPORT_STATES = ['queued', 'running', 'completed', 'failed'] as const;

export const exportStatusSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(EXPORT_STATES),
    progress: z.number().int().min(0).max(100),
    rows: z
      .number()
      .int()
      .optional()
      .meta({ description: 'Once completed: incidents in the file.' }),
    truncated: z
      .boolean()
      .optional()
      .meta({ description: `Once completed: more than ${String(MAX_EXPORT_ROWS)} matched.` }),
    filename: z.string().optional(),
    url: z.url().optional().meta({ description: 'Once completed: a fresh presigned GET URL.' }),
    expires_at: z.iso.datetime().optional(),
  })
  .meta({ id: 'ExportStatus' });
export type ExportStatusDto = z.infer<typeof exportStatusSchema>;
