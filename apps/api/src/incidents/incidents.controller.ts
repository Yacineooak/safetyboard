import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';

import { RequireCapability } from '../auth/access-policy.js';
import { IDEMPOTENCY_HEADER } from '../common/idempotency/idempotency-key.js';
import type { Page } from '../common/pagination/cursor.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import {
  createIncidentSchema,
  incidentDetailSchema,
  incidentPageSchema,
  incidentSchema,
  listIncidentsQuerySchema,
  timelineSchema,
  transitionIncidentSchema,
  updateIncidentSchema,
  type CreateIncident,
  type IncidentDetailDto,
  type IncidentDto,
  type ListIncidentsQuery,
  type Timeline,
  type TransitionIncident,
  type UpdateIncident,
} from './incidents.schemas.js';
import { IncidentsService } from './incidents.service.js';

const idParam = z.uuid();

@ApiTags('incidents')
@ApiProblemResponses(429, 500)
@Controller('incidents')
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @RequireCapability('read')
  @ApiOperation({ summary: 'List incidents, filtered and sorted, a page at a time' })
  @ApiOkResponse({ description: 'A page of incidents.', standardSchema: incidentPageSchema })
  @ApiProblemResponses(400)
  list(
    @Query({ schema: listIncidentsQuerySchema }) query: ListIncidentsQuery,
  ): Promise<Page<IncidentDto>> {
    return this.incidents.list(query);
  }

  @Post()
  @RequireCapability('incident:create')
  @ApiOperation({
    summary: 'Report an incident',
    description:
      'With an Idempotency-Key, a retry with the same body returns the original response ' +
      '(and Idempotent-Replayed: true) instead of creating a second incident.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: '1-255 characters from A-Z a-z 0-9 . _ : -, typically a UUID.',
  })
  @ApiCreatedResponse({ description: 'The reported incident.', standardSchema: incidentSchema })
  @ApiProblemResponses(400, 422)
  async create(
    @Body({ schema: createIncidentSchema }) body: CreateIncident,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<IncidentDto> {
    const result = await this.incidents.create(body, idempotencyKey);
    response.status(result.status);
    if (result.replayed) response.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Get(':id')
  @RequireCapability('read')
  @ApiOperation({ summary: 'Get an incident, with the transitions the caller may make' })
  @ApiOkResponse({ description: 'The incident.', standardSchema: incidentDetailSchema })
  @ApiProblemResponses(400, 404)
  get(@Param('id', { schema: idParam }) id: string): Promise<IncidentDetailDto> {
    return this.incidents.get(id);
  }

  @Patch(':id')
  @RequireCapability('incident:edit')
  @ApiOperation({
    summary: 'Edit an incident',
    description:
      'Send the version you read. Reporters may edit only their own incidents while they are ' +
      'reported; only managers and admins change the assignee. Closed incidents are read-only.',
  })
  @ApiOkResponse({ description: 'The updated incident.', standardSchema: incidentSchema })
  @ApiProblemResponses(400, 404, 409, 422)
  update(
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: updateIncidentSchema }) body: UpdateIncident,
  ): Promise<IncidentDto> {
    return this.incidents.update(id, body);
  }

  @Post(':id/transitions')
  @RequireCapability('incident:edit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Move an incident through the workflow',
    description:
      'reported → investigating → corrective_action → closed; closed → reopened (admins) → ' +
      'investigating. Closing needs every corrective action done or cancelled. An illegal ' +
      'move gets 409 invalid-transition with allowed_transitions.',
  })
  @ApiOkResponse({
    description: 'The incident after the move.',
    standardSchema: incidentDetailSchema,
  })
  @ApiProblemResponses(400, 404, 409)
  transition(
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: transitionIncidentSchema }) body: TransitionIncident,
  ): Promise<IncidentDetailDto> {
    return this.incidents.transition(id, body);
  }

  @Get(':id/timeline')
  @RequireCapability('read')
  @ApiOperation({
    summary: 'The audit trail of an incident, its corrective actions and its attachments',
  })
  @ApiOkResponse({ description: 'Oldest entry first.', standardSchema: timelineSchema })
  @ApiProblemResponses(400, 404)
  timeline(@Param('id', { schema: idParam }) id: string): Promise<Timeline> {
    return this.incidents.timeline(id);
  }
}
