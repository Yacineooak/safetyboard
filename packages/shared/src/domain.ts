import { z } from 'zod';

/** Realm roles issued by Keycloak in the `roles` claim. Ordered from most to least privileged. */
export const ROLES = ['admin', 'manager', 'reporter', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
export const roleSchema = z.enum(ROLES);

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const severitySchema = z.enum(SEVERITIES);

/** Incident lifecycle states. The allowed transitions between them live in the API service layer. */
export const INCIDENT_STATUSES = [
  'reported',
  'investigating',
  'corrective_action',
  'closed',
  'reopened',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export const incidentStatusSchema = z.enum(INCIDENT_STATUSES);

export const ACTION_STATUSES = ['open', 'in_progress', 'done', 'cancelled'] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];
export const actionStatusSchema = z.enum(ACTION_STATUSES);

/** Narrows an untrusted value (for example a JWT claim entry) to a known role. */
export function isRole(value: unknown): value is Role {
  return roleSchema.safeParse(value).success;
}

/** Orders severities from least to most severe; usable directly as an `Array#sort` comparator. */
export function compareSeverity(a: Severity, b: Severity): number {
  return SEVERITIES.indexOf(a) - SEVERITIES.indexOf(b);
}
