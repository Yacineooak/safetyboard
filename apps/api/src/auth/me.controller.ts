import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { roleSchema } from '@safetyboard/shared';
import { z } from 'zod';

import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { CurrentActor } from '../users/current-actor.js';
import { Authenticated } from './access-policy.js';
import { CurrentUser } from './current-user.decorator.js';
import type { Principal } from './principal.js';

export const meSchema = z
  .object({
    sub: z.string().meta({ description: 'Keycloak user id, the `sub` claim of the token.' }),
    tenant_id: z.uuid().meta({ description: 'Tenant every request of this caller runs in.' }),
    roles: z.array(roleSchema).meta({ description: 'Application roles from the token.' }),
    user_id: z.uuid().nullable().meta({
      description: 'The caller in this tenant (users.id), or null without a profile here.',
    }),
  })
  .meta({ id: 'Me' });
export type Me = z.infer<typeof meSchema>;

@ApiTags('auth')
@ApiProblemResponses(429, 500)
@Controller('me')
export class MeController {
  constructor(private readonly actor: CurrentActor) {}

  @Get()
  @Authenticated()
  @ApiOperation({ summary: 'The authenticated caller, as the API sees them' })
  @ApiOkResponse({ description: 'The verified identity of the caller.', standardSchema: meSchema })
  async get(@CurrentUser() user: Principal): Promise<Me> {
    const profile = await this.actor.profileOrNull();
    return {
      sub: user.subject,
      tenant_id: user.tenantId,
      roles: [...user.roles],
      user_id: profile?.id ?? null,
    };
  }
}
