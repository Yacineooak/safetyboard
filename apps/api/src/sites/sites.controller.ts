import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';

import { RequireCapability } from '../auth/access-policy.js';
import type { Page } from '../common/pagination/cursor.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import {
  createSiteSchema,
  listSitesQuerySchema,
  sitePageSchema,
  siteSchema,
  updateSiteSchema,
  type CreateSite,
  type ListSitesQuery,
  type SiteDto,
  type UpdateSite,
} from './sites.schemas.js';
import { SitesService } from './sites.service.js';

const idParam = z.uuid();

@ApiTags('sites')
@ApiProblemResponses(429, 500)
@Controller('sites')
export class SitesController {
  constructor(private readonly sites: SitesService) {}

  @Get()
  @RequireCapability('read')
  @ApiOperation({ summary: 'List sites' })
  @ApiOkResponse({ description: 'A page of sites.', standardSchema: sitePageSchema })
  @ApiProblemResponses(400)
  list(@Query({ schema: listSitesQuerySchema }) query: ListSitesQuery): Promise<Page<SiteDto>> {
    return this.sites.list(query);
  }

  @Get(':id')
  @RequireCapability('read')
  @ApiOperation({ summary: 'Get a site' })
  @ApiOkResponse({ description: 'The site.', standardSchema: siteSchema })
  @ApiProblemResponses(400, 404)
  get(@Param('id', { schema: idParam }) id: string): Promise<SiteDto> {
    return this.sites.get(id);
  }

  @Post()
  @RequireCapability('site:manage')
  @ApiOperation({ summary: 'Create a site' })
  @ApiCreatedResponse({ description: 'The created site.', standardSchema: siteSchema })
  @ApiProblemResponses(400, 409)
  create(@Body({ schema: createSiteSchema }) body: CreateSite): Promise<SiteDto> {
    return this.sites.create(body);
  }

  @Patch(':id')
  @RequireCapability('site:manage')
  @ApiOperation({ summary: 'Rename a site or change its address' })
  @ApiOkResponse({ description: 'The updated site.', standardSchema: siteSchema })
  @ApiProblemResponses(400, 404, 409)
  update(
    @Param('id', { schema: idParam }) id: string,
    @Body({ schema: updateSiteSchema }) body: UpdateSite,
  ): Promise<SiteDto> {
    return this.sites.update(id, body);
  }

  @Delete(':id')
  @RequireCapability('site:manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a site that has no incidents' })
  @ApiNoContentResponse({ description: 'The site was deleted.' })
  @ApiProblemResponses(400, 404, 409)
  async remove(@Param('id', { schema: idParam }) id: string): Promise<void> {
    await this.sites.remove(id);
  }
}
