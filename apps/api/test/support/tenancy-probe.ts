import {
  Body,
  type CanActivate,
  Controller,
  Delete,
  type ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  Module,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';

import { ProblemException } from '../../src/common/problem/problem.exception.js';
import { Site } from '../../src/db/entities/index.js';
import { setRequestTenant } from '../../src/tenancy/request-tenant.js';
import { TenantContext } from '../../src/tenancy/tenant-context.js';
import { parseTenantId } from '../../src/tenancy/tenant-id.js';

/** Header read by the test-only guard below. Production code never reads a tenant header. */
export const TEST_TENANT_HEADER = 'x-test-tenant-id';

/**
 * Test-only stand-in for the authentication guard (M4), which takes the tenant from a verified
 * token. Here the test chooses it through a header, so the tenancy layer can be exercised on
 * its own.
 */
@Injectable()
class TestTenantGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const tenantId = parseTenantId(request.headers[TEST_TENANT_HEADER]);
    if (tenantId !== undefined) setRequestTenant(request, tenantId);
    return true;
  }
}

const createSiteSchema = z.strictObject({
  name: z.string().min(1),
  tenantId: z.uuid().optional(),
  failAfterWrite: z.boolean().optional(),
});

/** Contexts captured by `/capture`, to prove they stop working once the request is over. */
export const capturedContexts: TenantContext[] = [];

/** Endpoints that use the request-scoped tenant context the way domain modules will. */
@UseGuards(TestTenantGuard)
@Controller('test-tenancy')
class TenancyProbeController {
  constructor(private readonly tenant: TenantContext) {}

  @Get('setting')
  async setting(): Promise<{ tenantId: string; setting: string | null }> {
    const rows = await this.tenant.manager.query<{ setting: string | null }[]>(
      `SELECT current_setting('app.tenant_id', true) AS setting`,
    );
    return { tenantId: this.tenant.tenantId, setting: rows[0]?.setting ?? null };
  }

  @Get('sites')
  async sites(): Promise<Pick<Site, 'id' | 'tenantId' | 'name'>[]> {
    const sites = await this.tenant.getRepository(Site).find({ order: { name: 'ASC' } });
    return sites.map(({ id, tenantId, name }) => ({ id, tenantId, name }));
  }

  @Get('sites/:id')
  async site(@Param('id', { schema: z.uuid() }) id: string): Promise<Site> {
    const site = await this.tenant.getRepository(Site).findOneBy({ id });
    if (site === null) throw new ProblemException('not-found');
    return site;
  }

  @Post('sites')
  async create(@Body({ schema: createSiteSchema }) body: z.infer<typeof createSiteSchema>) {
    const repository = this.tenant.getRepository(Site);
    const result = await repository.insert({
      // Defaults to the request's tenant; a test may try to write into another one.
      tenantId: body.tenantId ?? this.tenant.tenantId,
      name: body.name,
      address: null,
    });
    if (body.failAfterWrite === true) {
      throw new ProblemException('conflict', 'Simulated failure after the write.');
    }
    return { id: String(result.identifiers[0]?.id) };
  }

  @Delete('sites/:id')
  @HttpCode(200)
  async remove(@Param('id', { schema: z.uuid() }) id: string): Promise<{ affected: number }> {
    const result = await this.tenant.getRepository(Site).delete({ id });
    return { affected: result.affected ?? 0 };
  }

  @Get('capture')
  capture(): { captured: true } {
    capturedContexts.push(this.tenant);
    return { captured: true };
  }
}

@Module({ controllers: [TenancyProbeController] })
export class TenancyProbeModule {}
