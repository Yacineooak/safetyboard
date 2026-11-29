import { applyDecorators, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { ApiBearerAuth, ApiExtension } from '@nestjs/swagger';
import { ROLE_MATRIX, type Capability } from '@safetyboard/shared';

import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';

/** Name of the bearer security scheme in the OpenAPI document. */
export const BEARER_SECURITY_SCHEME = 'bearer';

export const ACCESS_POLICY = 'safetyboard:access-policy';

/**
 * Who may call a route. Every route declares exactly one, on the method or on its controller
 * (the method wins). A route without one is refused at startup and, should one slip through,
 * answered with 403.
 */
export type AccessPolicy =
  | { readonly kind: 'public' }
  | { readonly kind: 'authenticated' }
  | { readonly kind: 'capability'; readonly capability: Capability };

/**
 * No authentication: health probes and the like. A bearer token sent anyway is ignored. The
 * Swagger UI and the OpenAPI document are not Nest routes, so they are public without it.
 */
export function Public(): ClassDecorator & MethodDecorator {
  return SetMetadata(ACCESS_POLICY, { kind: 'public' } satisfies AccessPolicy);
}

/** Any caller with a valid access token, whatever their roles. */
export function Authenticated(): ClassDecorator & MethodDecorator {
  return applyDecorators(
    SetMetadata(ACCESS_POLICY, { kind: 'authenticated' } satisfies AccessPolicy),
    ApiBearerAuth(BEARER_SECURITY_SCHEME),
    ApiProblemResponses(401, 503),
  );
}

/**
 * Callers whose roles grant the capability in the role matrix. For a conditional grant (a
 * reporter's own incident, an action's owner) the route lets the role through, and the service
 * must still check the resource with `canEditIncident` / `canCompleteAction`.
 */
export function RequireCapability(capability: Capability): ClassDecorator & MethodDecorator {
  const roles = Object.entries(ROLE_MATRIX[capability])
    .filter(([, grant]) => grant !== false)
    .map(([role]) => role);
  return applyDecorators(
    SetMetadata(ACCESS_POLICY, { kind: 'capability', capability } satisfies AccessPolicy),
    ApiBearerAuth(BEARER_SECURITY_SCHEME),
    ApiExtension('x-required-capability', { capability, roles }),
    ApiProblemResponses(401, 403, 503),
  );
}

export function accessPolicyOf(
  reflector: Reflector,
  context: ExecutionContext,
): AccessPolicy | undefined {
  return reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_POLICY, [
    context.getHandler(),
    context.getClass(),
  ]);
}
