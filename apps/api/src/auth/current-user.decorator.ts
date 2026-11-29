import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import { requirePrincipal, type Principal } from './principal.js';

/** The principal of {@link CurrentUser}, resolved from the request. Exported for tests. */
export function currentUserOf(_data: unknown, context: ExecutionContext): Principal {
  return requirePrincipal(context.switchToHttp().getRequest<object>());
}

/** Injects the authenticated caller: `handler(@CurrentUser() user: Principal)`. */
export const CurrentUser = createParamDecorator(currentUserOf);
