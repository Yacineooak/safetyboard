import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiAcceptedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

import { RequireCapability } from '../auth/access-policy.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { ExportRateLimit } from '../throttling/request-throttler.guard.js';
import {
  exportIncidentsSchema,
  exportStatusSchema,
  type ExportIncidents,
  type ExportStatusDto,
} from './exports.schemas.js';
import { ExportsService } from './exports.service.js';

@ApiTags('exports')
@ApiProblemResponses(429, 500)
@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Post('incidents')
  @RequireCapability('export:csv')
  @ExportRateLimit()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Request a CSV export of incidents',
    description:
      'Filters as in the incident list, all optional. The export runs in the background: poll ' +
      'GET /exports/{id} until it is completed, then download its presigned URL. Exports have ' +
      'a stricter rate limit than other routes.',
  })
  @ApiAcceptedResponse({ description: 'The export is queued.', standardSchema: exportStatusSchema })
  @ApiProblemResponses(400)
  start(@Body({ schema: exportIncidentsSchema }) body: ExportIncidents): Promise<ExportStatusDto> {
    return this.exports.start(body);
  }

  @Get(':id')
  @RequireCapability('export:csv')
  @ApiOperation({
    summary: 'The status of one of your exports, and its download URL once completed',
    description: 'Only the user who requested an export can see it. The file expires after a day.',
  })
  @ApiOkResponse({ description: 'The export.', standardSchema: exportStatusSchema })
  @ApiProblemResponses(400, 404)
  status(@Param('id', { schema: z.uuid() }) id: string): Promise<ExportStatusDto> {
    return this.exports.status(id);
  }
}
