import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Module,
  Param,
  Post,
} from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { z } from 'zod';

import { Public, RequireCapability } from '../../src/auth/access-policy.js';
import { ProblemException } from '../../src/common/problem/problem.exception.js';
import { Site } from '../../src/db/entities/index.js';
import {
  OutsideTenantTransaction,
  RequestTransactions,
} from '../../src/tenancy/request-transactions.js';
import { TenantContext } from '../../src/tenancy/tenant-context.js';
import { bearer } from './tokens.js';

/**
 * `Authorization` header for a caller of `tenantId`. The tenant reaches the request the only way
 * it can in production: as the `tenant_id` claim of a verified access token.
 */
export function asTenant(tenantId: string): Promise<string> {
  return bearer({ tenantId, roles: ['admin'] });
}

const createSiteSchema = z.strictObject({
  name: z.string().min(1),
  tenantId: z.uuid().optional(),
  failAfterWrite: z.boolean().optional(),
});

/** Effects registered with `afterCommit` that actually ran. */
export const committedEffects: string[] = [];

/** Contexts captured by `/capture`, to prove they stop working once the request is over. */
export const capturedContexts: TenantContext[] = [];

/** Endpoints that use the request-scoped tenant context the way domain modules will. */
@RequireCapability('read')
@Controller('test-tenancy')
class TenancyProbeController {
  constructor(
    private readonly tenant: TenantContext,
    private readonly requests: RequestTransactions,
    @Inject(REQUEST) private readonly request: object,
  ) {}

  /** Two short transactions instead of one per request, as uploads do. */
  @Get('outside')
  @OutsideTenantTransaction()
  async outside(): Promise<{ inside: string[]; between: boolean }> {
    const setting = () =>
      this.tenant.manager
        .query<{ setting: string }[]>(`SELECT current_setting('app.tenant_id', true) AS setting`)
        .then(([row]) => row?.setting ?? '');
    const first = await this.requests.run(this.request, setting);
    let between = true;
    try {
      this.tenant.getRepository(Site);
    } catch {
      between = false;
    }
    const second = await this.requests.run(this.request, setting);
    return { inside: [first, second], between };
  }

  /** Asking for a tenant transaction where there is no tenant is a programming error. */
  @Public()
  @Get('public-outside')
  async publicOutside(): Promise<string> {
    return this.requests.run(this.request, () => Promise.resolve('unreachable'));
  }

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

  /** A public route has no tenant: touching tenant data there must fail. */
  @Public()
  @Get('public-sites')
  async publicSites(): Promise<number> {
    return (await this.tenant.getRepository(Site).find()).length;
  }

  @Post('sites')
  @RequireCapability('site:manage')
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
  @RequireCapability('site:manage')
  @HttpCode(200)
  async remove(@Param('id', { schema: z.uuid() }) id: string): Promise<{ affected: number }> {
    const result = await this.tenant.getRepository(Site).delete({ id });
    return { affected: result.affected ?? 0 };
  }

  @Get('after-commit/:mode')
  afterCommit(@Param('mode') mode: string): { registered: true } {
    this.tenant.afterCommit(() => {
      committedEffects.push(`first:${mode}`);
    });
    this.tenant.afterCommit(() => {
      if (mode === 'failing-effect') throw new Error('the effect failed');
      committedEffects.push(`second:${mode}`);
    });
    if (mode === 'rollback') throw new ProblemException('conflict', 'Rolled back on purpose.');
    return { registered: true };
  }

  @Get('capture')
  capture(): { captured: true } {
    capturedContexts.push(this.tenant);
    return { captured: true };
  }
}

@Module({ controllers: [TenancyProbeController] })
export class TenancyProbeModule {}
