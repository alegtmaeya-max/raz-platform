import type { MetadataRoute } from 'next';
import { getCourses } from '@/lib/catalog';
import { indexingEnabled, siteOrigin } from '@/lib/indexing';
import { contactLinks } from '@/lib/legal/content';
import { loadLegalCurrent } from '@/lib/legal/documents';
import { loadOrganization } from '@/lib/organization';

export const dynamic = 'force-dynamic';
const MAX_PAGES = 20;

// Public pages and published courses only. Empty while indexing is off or the origin is unknown.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteOrigin();
  if (!indexingEnabled() || !origin) return [];
  const [legal, organization] = await Promise.all([loadLegalCurrent(), loadOrganization()]);
  // Only pages that actually exist: legal texts once published, contact once an email or phone is entered.
  const paths = ['/', '/courses', ...(legal.privacy ? ['/privacy'] : []), ...(legal.terms ? ['/terms'] : []), ...(legal.refund ? ['/refund'] : []), ...contactLinks(organization).map(link => link.href)];
  const entries: MetadataRoute.Sitemap = paths.map(path => ({ url: `${origin}${path === '/' ? '' : path}` }));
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
