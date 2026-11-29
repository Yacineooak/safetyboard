import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

import { RequireCapability } from '../auth/access-policy.js';
import type { Page } from '../common/pagination/cursor.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import {
  actionListSchema,
  actionPageSchema,
  actionSchema,
  completeActionSchema,
  createActionSchema,
  listActionsQuerySchema,
  updateActionSchema,
  type ActionDto,
  type ActionList,
  type CompleteAction,
  type CreateAction,
  type ListActionsQuery,
  type UpdateAction,
} from './actions.schemas.js';
import { ActionsService } from './actions.service.js';

const idParam = z.uuid();

@ApiTags('corrective actions')
@ApiProblemResponses(429, 500)
@Controller('incidents/:incidentId/actions')
export class IncidentActionsController {
  constructor(private readonly actions: ActionsService) {}

  @Get()
  @RequireCapability('read')
  @ApiOperation({ summary: "List an incident's corrective actions, by due date" })
  @ApiOkResponse({ description: 'The corrective actions.', standardSchema: actionListSchema })
  @ApiProblemResponses(400, 404)
  list(@Param('incidentId', { schema: idParam }) incidentId: string): Promise<ActionList> {
    return this.actions.listForIncident(incidentId);
  }

  @Post()
  @RequireCapability('action:manage')
  @ApiOperation({ summary: 'Add a corrective action to an incident that is not closed' })
  @ApiCreatedResponse({ description: 'The created action.', standardSchema: actionSchema })
  @ApiProblemResponses(400, 404, 409, 422)
  create(
    @Param('incidentId', { schema: idParam }) incidentId: string,
    @Body({ schema: createActionSchema }) body: CreateAction,
  ): Promise<ActionDto> {
    return this.actions.create(incidentId, body);
  }
}

@ApiTags('corrective actions')
@ApiProblemResponses(429, 500)
@Controller('actions')
export class ActionsController {
  constructor(private readonly actions: ActionsService) {}

  @Get()
  @RequireCapability('read')
  @ApiOperation({ summary: 'List corrective actions across incidents (my actions, overdue...)' })
  @ApiOkResponse({ description: 'A page of corrective actions.', standardSchema: actionPageSchema })
  @ApiProblemResponses(400)
  list(
    @Query({ schema: listActionsQuerySchema }) query: ListActionsQuery,
  ): Promise<Page<ActionDto>> {
    return this.actions.list(query);
  }

  @Get(':id')
  @RequireCapability('read')
  @ApiOperation({ summary: 'Get a corrective action' })
  @ApiOkResponse({ description: 'The corrective action.', standardSchema: actionSchema })
  @ApiProblemResponses(400, 404)
  get(@Param('id', { schema: idParam }) id: string): Promise<ActionDto> {
    return this.actions.get(id);
  }

  @Patch(':id')
  @RequireCapability('action:manage')
  @ApiOperation({
    summary: 'Edit, reassign, start, reopen or cancel a corrective action',
    description: 'Send the version you read. Done and cancelled actions are final.',
  })
  @ApiOkResponse({ description: 'The updated action.', standardSchema: actionSchema })
  @ApiProblemResponses(400, 404, 409, 422)
  update(
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: updateActionSchema }) body: UpdateAction,
  ): Promise<ActionDto> {
    return this.actions.update(id, body);
  }

  @Post(':id/complete')
  @RequireCapability('action:complete')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark a corrective action done',
    description: 'Managers and admins may complete any action; reporters only their own.',
  })
  @ApiOkResponse({ description: 'The completed action.', standardSchema: actionSchema })
  @ApiProblemResponses(400, 404, 409)
  complete(
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: completeActionSchema }) body: CompleteAction,
  ): Promise<ActionDto> {
    return this.actions.complete(id, body);
  }
}
