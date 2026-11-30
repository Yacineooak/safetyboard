import { z } from 'zod';

import { pageQueryShape, pageSchema, sortSchema } from '../common/pagination/cursor.js';
import { singleLineText } from '../common/validation/single-line.js';
import type { Site } from '../db/entities/index.js';

const name = singleLineText(200);
const address = z.string().trim().min(1).max(500);

export const siteSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    address: z.string().nullable(),
    created_at: z.iso.datetime(),
  })
  .meta({ id: 'Site' });
export type SiteDto = z.infer<typeof siteSchema>;

export const sitePageSchema = pageSchema(siteSchema, 'SitePage');

export const SITE_SORT_FIELDS = ['name', 'created_at'] as const;

export const listSitesQuerySchema = z.strictObject({
  ...pageQueryShape,
  sort: sortSchema(SITE_SORT_FIELDS, 'name'),
  q: z.string().trim().min(1).max(100).optional().meta({ description: 'Matches the name.' }),
});
export type ListSitesQuery = z.infer<typeof listSitesQuerySchema>;

export const createSiteSchema = z
  .strictObject({ name, address: address.nullable().optional() })
  .meta({ id: 'CreateSite' });
export type CreateSite = z.infer<typeof createSiteSchema>;

export const updateSiteSchema = z
  .strictObject({ name: name.optional(), address: address.nullable().optional() })
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change.')
  .meta({ id: 'UpdateSite' });
export type UpdateSite = z.infer<typeof updateSiteSchema>;

export function toSiteDto(site: Site): SiteDto {
  return {
    id: site.id,
    name: site.name,
    address: site.address,
    created_at: site.createdAt.toISOString(),
  };
}
