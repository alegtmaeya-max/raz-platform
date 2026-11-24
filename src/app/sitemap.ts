import type { MetadataRoute } from 'next';
import { getCourses } from '@/lib/catalog';
import { indexingEnabled, siteOrigin } from '@/lib/indexing';

export const dynamic = 'force-dynamic';
const MAX_PAGES = 20;

// Public pages and published courses only. Empty while indexing is off or the origin is unknown.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteOrigin();
  if (!indexingEnabled() || !origin) return [];
  const entries: MetadataRoute.Sitemap = ['/', '/courses', '/privacy', '/terms', '/contact'].map(path => ({ url: `${origin}${path === '/' ? '' : path}` }));
  let query: Parameters<typeof getCourses>[0];
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const page = await getCourses(query);
    if (page.state !== 'ready') break;
    for (const course of page.courses) entries.push({ url: `${origin}/courses/${course.slug}` });
    if (!page.has_more || !page.next_cursor) break;
    query = { q: '', category: '', cursor: page.next_cursor, categoryCursor: '' };
  }
  return entries;
}
