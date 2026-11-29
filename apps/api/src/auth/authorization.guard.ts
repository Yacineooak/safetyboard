import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mayAttempt } from '@safetyboard/shared';
import type { Request, Response } from 'express';

import { ProblemException } from '../common/problem/problem.exception.js';
import { accessPolicyOf } from './access-policy.js';
import { authenticationFailureOf, principalOf, type AuthenticationFailure } from './principal.js';

/** Realm named in `WWW-Authenticate` challenges (RFC 6750 §3). */
export const AUTH_REALM = 'safetyboard';

/** Client-facing explanations. The precise reason is logged, not returned. */
const DETAIL: Readonly<Record<Exclude<AuthenticationFailure, 'key-set-unavailable'>, string>> = {
  missing: 'This resource requires a bearer access token.',
  expired: 'The access token has expired.',
  'not-yet-valid': 'The access token is not valid yet.',
  malformed: 'The access token is not valid for this API.',
  signature: 'The access token is not valid for this API.',
  algorithm: 'The access token is not valid for this API.',
  'unknown-key': 'The access token is not valid for this API.',
  issuer: 'The access token is not valid for this API.',
  audience: 'The access token is not valid for this API.',
  claims: 'The access token is not valid for this API.',
  tenant: 'The access token is not valid for this API.',
};

/** RFC 6750 challenge: no error code when no credentials were sent, `invalid_token` otherwise. */
export function bearerChallenge(failure: Exclude<AuthenticationFailure, 'key-set-unavailable'>) {
  if (failure === 'missing') return `Bearer realm="${AUTH_REALM}"`;
  // DETAIL values contain no quotes or backslashes, so they need no escaping.
  return `Bearer realm="${AUTH_REALM}", error="invalid_token", error_description="${DETAIL[failure].slice(0, -1)}"`;
}

/**
 * Last global guard, after authentication and rate limiting. Deny by default: a route must be
 * public, or the caller must be authenticated and, where the route names a capability, hold a
 * role that grants it. Missing or invalid tokens get 401 with a `WWW-Authenticate` challenge;
 * an unavailable key set gets 503; insufficient roles, or a route without an access policy,
 * get 403.
 */
@Injectable()
export class AuthorizationGuard implements CanActivate {
  private readonly logger = new Logger(AuthorizationGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const policy = accessPolicyOf(this.reflector, context);
    if (policy?.kind === 'public') return true;

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const principal = principalOf(request);

    if (principal === undefined) {
      const failure = authenticationFailureOf(request) ?? 'missing';
      if (failure === 'key-set-unavailable') {
        throw new ProblemException(
          'service-unavailable',
          'Authentication is temporarily unavailable.',
        );
      }
      if (failure !== 'missing') {
        this.logger.log({ reason: failure }, 'Rejected an invalid access token');
      }
      http.getResponse<Response>().setHeader('WWW-Authenticate', bearerChallenge(failure));
      throw new ProblemException('unauthorized', DETAIL[failure]);
    }

    if (policy === undefined) {
      // The startup audit makes this unreachable for routes known at bootstrap.
      this.logger.error(
        { route: `${context.getClass().name}.${context.getHandler().name}` },
        'Refused a request to a route without an access policy',
      );
      throw new ProblemException('forbidden');
    }
    if (policy.kind === 'capability' && !mayAttempt(principal.roles, policy.capability)) {
      throw new ProblemException('forbidden');
    }
    return true;
  }
}
