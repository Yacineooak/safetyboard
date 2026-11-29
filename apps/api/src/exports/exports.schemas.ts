import { INCIDENT_STATUSES, SEVERITIES } from '@safetyboard/shared';
import { z } from 'zod';

/** A synchronous export stays bounded; larger ones move to the background job (M7). */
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

export const exportSchema = z
  .object({
    id: z.uuid(),
    rows: z.number().int().meta({ description: 'Incidents in the file.' }),
    filename: z.string(),
    url: z.url().meta({ description: 'Presigned GET URL for the CSV file.' }),
    expires_at: z.iso.datetime(),
  })
  .meta({ id: 'Export' });
export type ExportDto = z.infer<typeof exportSchema>;
