import { createHash } from 'node:crypto';

import { z } from 'zod';

import { ProblemException } from '../problem/problem.exception.js';

export const IDEMPOTENCY_HEADER = 'idempotency-key';

/** Printable, header-safe keys; clients typically send a UUID. */
export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{1,255}$/, 'Use 1-255 characters from A-Z a-z 0-9 . _ : -');

/** Parses the optional header; 400 when it is malformed. */
export function idempotencyKeyOf(header: string | string[] | undefined): string | undefined {
  if (header === undefined) return undefined;
  const result = idempotencyKeySchema.safeParse(Array.isArray(header) ? header[0] : header);
  if (result.success) return result.data;
  throw new ProblemException(
    'bad-request',
    'Idempotency-Key must be 1-255 characters from A-Z a-z 0-9 . _ : -',
  );
}

/** JSON with object keys sorted, so equal bodies hash equally whatever their key order. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}

/**
 * SHA-256 of the validated body and the caller. Including the caller means another user of
 * the tenant who reuses a key gets 422, never someone else's response.
 */
export function requestHash(userId: string, body: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify({ user: userId, body: canonical(body) }))
    .digest('hex');
}
