import {
  INCIDENT_STATUSES,
  incidentStatusSchema,
  SEVERITIES,
  severitySchema,
} from '@safetyboard/shared';
import { z } from 'zod';

import { pageQueryShape, pageSchema, sortSchema } from '../common/pagination/cursor.js';
import { singleLineText } from '../common/validation/single-line.js';
import type { Incident } from '../db/entities/index.js';

/** Clock skew tolerated when checking that an incident did not happen in the future. */
export const FUTURE_TOLERANCE_MS = 5 * 60_000;

const title = singleLineText(200);
const description = z.string().trim().min(1).max(10_000);
const occurredAt = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => Date.parse(value) <= Date.now() + FUTURE_TOLERANCE_MS,
    'Must not be in the future.',
  )
  .meta({ description: 'When it happened (ISO 8601 with an offset), not in the future.' });
const version = z
  .number()
  .int()
  .min(1)
  .meta({ description: 'The version you read. A stale version gets 409 conflict.' });

export const incidentSchema = z
  .object({
    id: z.uuid(),
    reference: z.string().meta({ description: 'Unique per tenant, for example INC-2026-0042.' }),
    title: z.string(),
    description: z.string(),
    severity: severitySchema,
    status: incidentStatusSchema,
    site_id: z.uuid(),
    occurred_at: z.iso.datetime(),
    reported_by: z.uuid(),
    assigned_to: z.uuid().nullable(),
    version: z.number().int(),
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
    closed_at: z.iso.datetime().nullable(),
  })
  .meta({ id: 'Incident' });
export type IncidentDto = z.infer<typeof incidentSchema>;

export const incidentDetailSchema = incidentSchema
  .extend({
    open_actions: z
      .number()
      .int()
      .meta({ description: 'Corrective actions that are neither done nor cancelled.' }),
    allowed_transitions: z
      .array(incidentStatusSchema)
      .meta({ description: 'The statuses the caller may move the incident to now.' }),
  })
  .meta({ id: 'IncidentDetail' });
export type IncidentDetailDto = z.infer<typeof incidentDetailSchema>;

export const incidentPageSchema = pageSchema(incidentSchema, 'IncidentPage');

export const INCIDENT_SORT_FIELDS = [
  'created_at',
  'occurred_at',
  'updated_at',
  'severity',
] as const;

/** `a,b,c` into a non-empty list of allowed values. */
function csvOf<Values extends readonly [string, ...string[]]>(values: Values) {
  return z
    .string()
    .transform((raw) => raw.split(',').map((part) => part.trim()))
    .pipe(z.array(z.enum(values)).min(1))
    .meta({ description: `Comma-separated: ${values.join(', ')}.` });
}

export const listIncidentsQuerySchema = z.strictObject({
  ...pageQueryShape,
  sort: sortSchema(INCIDENT_SORT_FIELDS, '-created_at'),
  status: csvOf(INCIDENT_STATUSES).optional(),
  severity: csvOf(SEVERITIES).optional(),
  site_id: z.uuid().optional(),
  reported_by: z.uuid().optional(),
  assigned_to: z.uuid().optional(),
  q: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .meta({ description: 'Matches the title or the reference.' }),
  occurred_after: z.iso.datetime({ offset: true }).optional(),
  occurred_before: z.iso.datetime({ offset: true }).optional(),
});
export type ListIncidentsQuery = z.infer<typeof listIncidentsQuerySchema>;

export const createIncidentSchema = z
  .strictObject({
    site_id: z.uuid(),
    title,
    description,
    severity: severitySchema,
    occurred_at: occurredAt,
  })
  .meta({ id: 'CreateIncident' });
export type CreateIncident = z.infer<typeof createIncidentSchema>;

export const updateIncidentSchema = z
  .strictObject({
    version,
    site_id: z.uuid().optional(),
    title: title.optional(),
    description: description.optional(),
    severity: severitySchema.optional(),
    occurred_at: occurredAt.optional(),
    assigned_to: z
      .uuid()
      .nullable()
      .optional()
      .meta({ description: 'Managers and admins only; null unassigns.' }),
  })
  .refine((body) => Object.keys(body).length > 1, 'Send at least one field to change.')
  .meta({ id: 'UpdateIncident' });
export type UpdateIncident = z.infer<typeof updateIncidentSchema>;

export const transitionIncidentSchema = z
  .strictObject({ to: incidentStatusSchema, version })
  .meta({ id: 'TransitionIncident' });
export type TransitionIncident = z.infer<typeof transitionIncidentSchema>;

export const timelineEntrySchema = z
  .object({
    id: z
      .uuid()
      .meta({ description: 'Random id of the audit entry. Entries are listed oldest first.' }),
    action: z.string(),
    entity_type: z.enum(['incident', 'corrective_action', 'attachment']),
    entity_id: z.uuid(),
    actor: z.object({ id: z.uuid(), display_name: z.string() }).nullable(),
    changes: z.record(z.string(), z.unknown()),
    created_at: z.iso.datetime(),
  })
  .meta({ id: 'TimelineEntry' });
export const timelineSchema = z
  .object({ items: z.array(timelineEntrySchema) })
  .meta({ id: 'Timeline' });
export type Timeline = z.infer<typeof timelineSchema>;

export function toIncidentDto(incident: Incident): IncidentDto {
  return {
    id: incident.id,
    reference: incident.reference,
    title: incident.title,
    description: incident.description,
    severity: incident.severity,
    status: incident.status,
    site_id: incident.siteId,
    occurred_at: incident.occurredAt.toISOString(),
    reported_by: incident.reportedBy,
    assigned_to: incident.assignedTo,
    version: incident.version,
    created_at: incident.createdAt.toISOString(),
    updated_at: incident.updatedAt.toISOString(),
    closed_at: incident.closedAt?.toISOString() ?? null,
  };
}
