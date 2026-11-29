import { z } from 'zod';

import { incidentStatusSchema } from './domain.js';

/**
 * Stable identifiers for every error the API returns (RFC 9457 `type`). Each one is
 * documented under the matching heading of docs/api/problems.md, which the URI points to.
 */
export const PROBLEM_TYPE_BASE_URI =
  'https://github.com/Yacineooak/safetyboard/blob/main/docs/api/problems.md#';

export const PROBLEM_TYPES = {
  'validation-error': { status: 400, title: 'Request validation failed' },
  'malformed-request': { status: 400, title: 'Malformed request' },
  'bad-request': { status: 400, title: 'Bad request' },
  unauthorized: { status: 401, title: 'Authentication required' },
  forbidden: { status: 403, title: 'Forbidden' },
  'not-found': { status: 404, title: 'Not found' },
  'method-not-allowed': { status: 405, title: 'Method not allowed' },
  conflict: { status: 409, title: 'Conflict' },
  'invalid-transition': { status: 409, title: 'Workflow transition not allowed' },
  'payload-too-large': { status: 413, title: 'Payload too large' },
  'unsupported-media-type': { status: 415, title: 'Unsupported media type' },
  'unprocessable-content': { status: 422, title: 'Unprocessable content' },
  'rate-limited': { status: 429, title: 'Too many requests' },
  'internal-error': { status: 500, title: 'Internal server error' },
  'service-unavailable': { status: 503, title: 'Service unavailable' },
} as const satisfies Record<string, { status: number; title: string }>;

export type ProblemSlug = keyof typeof PROBLEM_TYPES;

export function problemTypeUri(slug: ProblemSlug): string {
  return `${PROBLEM_TYPE_BASE_URI}${slug}`;
}

/** One failed field, located with a JSON Pointer (RFC 6901) into the given request part. */
export const problemFieldErrorSchema = z.object({
  detail: z.string(),
  pointer: z.string(),
  location: z.enum(['body', 'query', 'path']),
});
export type ProblemFieldError = z.infer<typeof problemFieldErrorSchema>;

/** RFC 9457 problem details, the body of every error response from the API. */
export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  detail: z.string().optional(),
  instance: z.string().optional(),
  request_id: z.string(),
  errors: z.array(problemFieldErrorSchema).optional(),
  checks: z.record(z.string(), z.unknown()).optional(),
  /** For `invalid-transition`: the statuses the caller may move the incident to instead. */
  allowed_transitions: z.array(incidentStatusSchema).optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;
