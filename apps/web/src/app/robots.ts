import type { MetadataRoute } from 'next';

/** An internal tool for signed-in teams: nothing here is for search engines. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } };
}
