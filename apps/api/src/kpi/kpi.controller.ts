import { Controller, Get, Module, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SEVERITIES } from '@safetyboard/shared';
import { Between } from 'typeorm';

import { RequireCapability } from '../auth/access-policy.js';
import { KpiDaily } from '../db/entities/index.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import {
  kpiListSchema,
  kpiQuerySchema,
  kpiRange,
  type KpiList,
  type KpiQuery,
} from './kpi-range.js';

@ApiTags('dashboard')
@ApiProblemResponses(429, 500)
@Controller('kpis')
export class KpiController {
  constructor(private readonly tenant: TenantContext) {}

  @Get()
  @RequireCapability('read')
  @ApiOperation({
    summary: "The tenant's daily figures, oldest first",
    description: 'Written nightly by the kpi-aggregate job; a day without a run has no entry.',
  })
  @ApiOkResponse({ description: 'One entry per aggregated day.', standardSchema: kpiListSchema })
  @ApiProblemResponses(400)
  async list(@Query({ schema: kpiQuerySchema }) query: KpiQuery): Promise<KpiList> {
    const { from, to } = kpiRange(query);
    const days = await this.tenant
      .getRepository(KpiDaily)
      .find({ where: { day: Between(from, to) }, order: { day: 'ASC' } });
    return {
      items: days.map((day) => ({
        day: day.day,
        open_incidents: day.openIncidents,
        overdue_actions: day.overdueActions,
        mean_hours_to_close: day.meanHoursToClose === null ? null : Number(day.meanHoursToClose),
        severity_counts: Object.fromEntries(
          SEVERITIES.map((severity) => [severity, day.severityCounts[severity] ?? 0]),
        ),
      })),
    };
  }
}

@Module({ controllers: [KpiController] })
export class KpiModule {}
