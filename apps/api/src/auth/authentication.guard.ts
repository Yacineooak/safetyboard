import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { setRequestTenant } from '../tenancy/request-tenant.js';
import { accessPolicyOf } from './access-policy.js';
import {
  AccessTokenVerifier,
  InvalidTokenError,
  KeySetUnavailableError,
} from './access-token-verifier.js';
import { bearerTokenOf } from './bearer-token.js';
import { setAuthenticationFailure, setRequestPrincipal } from './principal.js';

/**
 * First global guard: verifies the bearer token of every non-public route. A valid token
 * becomes the request's principal and sets its tenant, the only place the tenant is ever set
 * (ADR-0004). This guard never rejects a request: it records why there is no principal, the
 * rate limiter counts the request against the client's IP (and its user, when known), and only
 * then the authorization guard answers 401, 403 or 503. That way, requests with missing or
 * forged tokens use up the per-IP budget too.
 */
@Injectable()
export class AuthenticationGuard implements CanActivate {
  private readonly logger = new Logger(AuthenticationGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: AccessTokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (accessPolicyOf(this.reflector, context)?.kind === 'public') return true;

    const request = context.switchToHttp().getRequest<Request>();
    const credential = bearerTokenOf(request.headers.authorization);
    if ('failure' in credential) {
      setAuthenticationFailure(request, credential.failure);
      return true;
    }

    try {
      const principal = await this.verifier.verify(credential.token);
      setRequestPrincipal(request, principal);
      setRequestTenant(request, principal.tenantId);
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        setAuthenticationFailure(request, error.reason);
      } else if (error instanceof KeySetUnavailableError) {
        this.logger.warn({ err: error.cause }, 'Cannot verify access tokens: key set unavailable');
        setAuthenticationFailure(request, 'key-set-unavailable');
      } else {
        throw error;
      }
    }
    return true;
  }
}
