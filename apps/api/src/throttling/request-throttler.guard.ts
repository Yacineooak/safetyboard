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

/** Counts requests to upload routes against their user, on top of the IP and user limits. */
export const UPLOAD_THROTTLER = 'upload';

/** The stricter per-route limits, each with its own small budget per user. */
export type RouteThrottler = typeof EXPORT_THROTTLER | typeof UPLOAD_THROTTLER;

const ROUTE_THROTTLER = 'safetyboard:route-throttler';

/** Puts a route under the stricter per-user export limit (RATE_LIMIT_EXPORT_MAX_REQUESTS). */
export const ExportRateLimit = () => SetMetadata(ROUTE_THROTTLER, EXPORT_THROTTLER);

/**
 * Puts a route under the stricter per-user upload limit (RATE_LIMIT_UPLOAD_MAX_REQUESTS). The
 * guard runs before the body is read, so a refused upload costs no parsing and no storage.
 */
export const UploadRateLimit = () => SetMetadata(ROUTE_THROTTLER, UPLOAD_THROTTLER);

/** Whether the handler being run is under the `name` limit. */
export function isLimitedRoute(context: ExecutionContext, name: RouteThrottler): boolean {
  return Reflect.getMetadata(ROUTE_THROTTLER, context.getHandler()) === name;
}

/** Exempts a route or controller from every limit (health probes). */
export const SkipAllThrottlers = () =>
  SkipThrottle({
    [IP_THROTTLER]: true,
    [USER_THROTTLER]: true,
    [EXPORT_THROTTLER]: true,
    [UPLOAD_THROTTLER]: true,
  });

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
