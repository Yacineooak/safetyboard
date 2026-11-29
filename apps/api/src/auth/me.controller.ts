import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { roleSchema } from '@safetyboard/shared';
import { z } from 'zod';

import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { Authenticated } from './access-policy.js';
import { CurrentUser } from './current-user.decorator.js';
import type { Principal } from './principal.js';

export const meSchema = z
  .object({
    sub: z.string().meta({ description: 'Keycloak user id, the `sub` claim of the token.' }),
    tenant_id: z.uuid().meta({ description: 'Tenant every request of this caller runs in.' }),
    roles: z.array(roleSchema).meta({ description: 'Application roles from the token.' }),
  })
  .meta({ id: 'Me' });
export type Me = z.infer<typeof meSchema>;

@ApiTags('auth')
@ApiProblemResponses(429, 500)
@Controller('me')
export class MeController {
  @Get()
  @Authenticated()
  @ApiOperation({ summary: 'The authenticated caller, as the API sees them' })
  @ApiOkResponse({ description: 'The verified identity of the caller.', standardSchema: meSchema })
  get(@CurrentUser() user: Principal): Me {
    return { sub: user.subject, tenant_id: user.tenantId, roles: [...user.roles] };
  }
}
