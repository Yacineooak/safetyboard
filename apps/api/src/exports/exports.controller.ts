import { Body, Controller, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequireCapability } from '../auth/access-policy.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { ExportRateLimit } from '../throttling/request-throttler.guard.js';
import {
  exportIncidentsSchema,
  exportSchema,
  type ExportDto,
  type ExportIncidents,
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
  @ApiOperation({
    summary: 'Export incidents as CSV',
    description:
      'Filters as in the incident list, all optional. Returns a presigned URL to a CSV file ' +
      '(UTF-8, RFC 4180) that expires; the file itself is deleted after a day. Exports have a ' +
      'stricter rate limit than other routes.',
  })
  @ApiCreatedResponse({
    description: 'The export and where to download it.',
    standardSchema: exportSchema,
  })
  @ApiProblemResponses(400, 422)
  exportIncidents(
    @Body({ schema: exportIncidentsSchema }) body: ExportIncidents,
  ): Promise<ExportDto> {
    return this.exports.exportIncidents(body);
  }
}
