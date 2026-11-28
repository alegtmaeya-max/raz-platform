import type { MetadataRoute } from 'next';
export const dynamic = 'force-dynamic';
import { indexingEnabled, PRIVATE_PATHS, siteOrigin } from '@/lib/indexing';

export default function robots(): MetadataRoute.Robots {
  if (!indexingEnabled()) return { rules: { userAgent: '*', disallow: '/' } };
  const origin = siteOrigin();
  return {
    rules: { userAgent: '*', allow: '/', disallow: PRIVATE_PATHS },
    ...(origin ? { sitemap: `${origin}/sitemap.xml` } : {}),
  };
}
