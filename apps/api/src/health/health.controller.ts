import { Controller, Get } from '@nestjs/common';
import { HealthCheckService, type HealthCheckResult } from '@nestjs/terminus';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from '../auth/access-policy.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { SkipAllThrottlers } from '../throttling/request-throttler.guard.js';
import { livenessSchema, readinessSchema, type Liveness } from './health.schemas.js';
import { PostgresHealthIndicator } from './postgres.health.js';
import { RedisHealthIndicator } from './redis.health.js';

// Probes run every few seconds from orchestrators: no credentials, never rate limited.
@Public()
@SkipAllThrottlers()
@ApiTags('health')
@ApiProblemResponses(500)
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly redis: RedisHealthIndicator,
    private readonly postgres: PostgresHealthIndicator,
  ) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness: the process is up and serving HTTP' })
  @ApiOkResponse({ description: 'The API process is alive.', standardSchema: livenessSchema })
  live(): Liveness {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness: every dependency the API needs is reachable' })
  @ApiOkResponse({ description: 'All dependencies are up.', standardSchema: readinessSchema })
  @ApiProblemResponses(503)
  ready(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.redis.check('redis'),
      () => this.postgres.check('postgres'),
    ]);
  }
}
