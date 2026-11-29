import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { roleSchema } from '@safetyboard/shared';
import { z } from 'zod';

import { RequireCapability } from '../auth/access-policy.js';
import { User } from '../db/entities/index.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { TenantContext } from '../tenancy/tenant-context.js';

/** Tenants have tens of users, not thousands: the list is returned whole. */
export const MAX_LISTED_USERS = 500;

export const userSummarySchema = z
  .object({ id: z.uuid(), display_name: z.string(), role: roleSchema })
  .meta({ id: 'UserSummary' });
export const userListSchema = z
  .object({ items: z.array(userSummarySchema) })
  .meta({ id: 'UserList' });
type UserList = z.infer<typeof userListSchema>;

@ApiTags('users')
@ApiProblemResponses(429, 500)
@Controller('users')
export class UsersController {
  constructor(private readonly tenant: TenantContext) {}

  @Get()
  @RequireCapability('read')
  @ApiOperation({
    summary: 'List the members of the tenant',
    description: 'For pickers such as an action owner or an incident assignee. No emails.',
  })
  @ApiOkResponse({ description: 'The tenant members by name.', standardSchema: userListSchema })
  async list(): Promise<UserList> {
    const users = await this.tenant
      .getRepository(User)
      .find({ order: { displayName: 'ASC', id: 'ASC' }, take: MAX_LISTED_USERS });
    return {
      items: users.map((user) => ({
        id: user.id,
        display_name: user.displayName,
        role: user.role,
      })),
    };
  }
}
