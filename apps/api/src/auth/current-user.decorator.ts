import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import { principalOf, type Principal } from './principal.js';

/** The principal of {@link CurrentUser}, resolved from the request. Exported for tests. */
export function currentUserOf(_data: unknown, context: ExecutionContext): Principal {
  const principal = principalOf(context.switchToHttp().getRequest<object>());
  // Only reachable on a public route, where using the caller's identity is a programming error.
  if (principal === undefined) {
    throw new Error('@CurrentUser() was used on a route that does not authenticate its caller');
  }
  return principal;
}

/** Injects the authenticated caller: `handler(@CurrentUser() user: Principal)`. */
export const CurrentUser = createParamDecorator(currentUserOf);
