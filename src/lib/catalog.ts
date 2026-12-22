import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { supabaseConfig } from '@/lib/config';
import { loadCatalogBrowse, type BrowseQuery } from '@/lib/catalog-browse';
import { CATALOG_REVALIDATE_SECONDS, CATALOG_TAG, withCatalogCache, type CacheWrap } from '@/lib/catalog-cache';
import { loadCatalogPage, loadPublicCourse, type CatalogPageQuery, type CoursePageQuery, type RpcReader } from '@/lib/catalog-pages';

export type { Course, Offering } from '@/lib/catalog-data';

// The database is far from the servers, so the views every visitor starts from are kept for a short time and expired on admin changes.
const wrap: CacheWrap = (fn, keyParts) => unstable_cache(fn, ['public-catalog', ...keyParts], { revalidate: CATALOG_REVALIDATE_SECONDS, tags: [CATALOG_TAG] });

function publicSource(): RpcReader | null {
  const config = supabaseConfig();
  if (!config) return null;
  const db = createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) },
  });
  const reader: RpcReader = (name, args) => db.rpc(name, args);
  return withCatalogCache(reader, wrap);
}

export function getCourses(query?: CatalogPageQuery) {
  return loadCatalogPage(publicSource(), query);
}

export function getCourse(slug: string, query?: CoursePageQuery) {
  return loadPublicCourse(publicSource(), slug, query);
}

export function getCatalogBrowse(query: BrowseQuery) {
  return loadCatalogBrowse(publicSource(), query);
}
