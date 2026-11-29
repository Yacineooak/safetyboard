import { type ExecutionContext, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

import type { AccessTokenVerifier } from '../../src/auth/access-token-verifier.js';
import { AuthenticationGuard } from '../../src/auth/authentication.guard.js';
import { AuthorizationGuard, bearerChallenge } from '../../src/auth/authorization.guard.js';
import { setRequestPrincipal } from '../../src/auth/principal.js';
import { ProblemException } from '../../src/common/problem/problem.exception.js';
import { parseTenantId } from '../../src/tenancy/tenant-id.js';
import { ALDER } from '../support/tokens.js';

// Stand-ins for a controller class and its route handler, without any access policy metadata.
function UndeclaredController(): void {
  // Only its identity and name matter.
}
function handler(): void {
  // Only its identity and name matter.
}

function contextFor(request: object, response: object = { setHeader: vi.fn() }) {
  return {
    getHandler: () => handler,
    getClass: () => UndeclaredController,
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ExecutionContext;
}

describe('AuthorizationGuard', () => {
  it('denies an authenticated caller on a route without an access policy', () => {
    const request = {};
    const tenantId = parseTenantId(ALDER);
    if (tenantId === undefined) throw new Error('fixture must be valid');
    setRequestPrincipal(request, {
      subject: 'admin',
      tenantId,
      roles: ['admin'],
      expiresAt: new Date(Date.now() + 60_000),
    });

    const guard = new AuthorizationGuard(new Reflector());
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    expect(() => guard.canActivate(contextFor(request))).toThrow(ProblemException);
    expect(() => guard.canActivate(contextFor(request))).toThrow(
      expect.objectContaining({ slug: 'forbidden' }),
    );
    expect(logged).toHaveBeenCalledWith(
      { route: 'UndeclaredController.handler' },
      'Refused a request to a route without an access policy',
    );
    logged.mockRestore();
  });

  it('answers 401 when no authentication ran at all', () => {
    const response = { setHeader: vi.fn() };
    const guard = new AuthorizationGuard(new Reflector());

    expect(() => guard.canActivate(contextFor({}, response))).toThrow(
      expect.objectContaining({ slug: 'unauthorized' }),
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'WWW-Authenticate',
      'Bearer realm="safetyboard"',
    );
  });
});

describe('bearerChallenge', () => {
  it('follows RFC 6750: an error code only when a token was presented', () => {
    expect(bearerChallenge('missing')).toBe('Bearer realm="safetyboard"');
    expect(bearerChallenge('expired')).toBe(
      'Bearer realm="safetyboard", error="invalid_token", error_description="The access token has expired"',
    );
  });
});

describe('AuthenticationGuard', () => {
  it('lets unexpected verifier errors propagate, so they become a 500 and are logged', async () => {
    const bug = new RangeError('programming error');
    const verifier = { verify: () => Promise.reject(bug) } as unknown as AccessTokenVerifier;
    const guard = new AuthenticationGuard(new Reflector(), verifier);
    const request = { headers: { authorization: 'Bearer abc.def.ghi' } };

    await expect(guard.canActivate(contextFor(request))).rejects.toBe(bug);
  });
});
