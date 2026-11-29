import { createHash } from 'node:crypto';

import { type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import type { Response } from 'express';

import { principalOf } from '../auth/principal.js';
import { ProblemException } from '../common/problem/problem.exception.js';

/** Counts every request against the client IP (`req.ip`, see TRUST_PROXY). */
export const IP_THROTTLER = 'ip';
/** Counts authenticated requests against their user, keyed on `tenant_id:sub`. */
export const USER_THROTTLER = 'user';

/** Counts requests to export routes against their user, on top of the other two limits. */
export const EXPORT_THROTTLER = 'export';

const EXPORT_RATE_LIMITED = 'safetyboard:export-rate-limited';

/** Puts a route under the stricter per-user export limit (RATE_LIMIT_EXPORT_MAX_REQUESTS). */
export const ExportRateLimit = () => SetMetadata(EXPORT_RATE_LIMITED, true);

export function isExportRoute(context: ExecutionContext): boolean {
  return Reflect.getMetadata(EXPORT_RATE_LIMITED, context.getHandler()) === true;
}

/** Exempts a route or controller from every limit (health probes). */
export const SkipAllThrottlers = () =>
  SkipThrottle({ [IP_THROTTLER]: true, [USER_THROTTLER]: true, [EXPORT_THROTTLER]: true });

/** The per-user tracker: the same Keycloak user id in two tenants gets two budgets. */
export function userTrackerOf(request: object): string | undefined {
  const principal = principalOf(request);
  return principal === undefined ? undefined : `${principal.tenantId}:${principal.subject}`;
}

/**
 * One budget per tracker across all routes, unlike the library default (one per route). The
 * hash keeps IP addresses and user ids out of Redis key names.
 */
export function throttleKey(_context: ExecutionContext, tracker: string, name: string): string {
  return createHash('sha256').update(`${name}:${tracker}`).digest('hex');
}

/**
 * The library guard with a standard `Retry-After` header. It already sets `Retry-After-<name>`
 * and `X-RateLimit-*-<name>` for each named throttler; clients should not need to know names.
 */
@Injectable()
export class RequestThrottlerGuard extends ThrottlerGuard {
  protected override throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', String(detail.timeToBlockExpire));
    return Promise.reject(new ProblemException('rate-limited'));
  }
}
