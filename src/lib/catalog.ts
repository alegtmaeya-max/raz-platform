import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { supabaseConfig } from '@/lib/config';
import { loadCatalogBrowse, type BrowseQuery } from '@/lib/catalog-browse';
import { loadCatalogPage, loadPublicCourse, type CatalogPageQuery, type CoursePageQuery, type RpcReader } from '@/lib/catalog-pages';

export type { Course, Offering } from '@/lib/catalog-data';

function publicSource(): RpcReader | null {
  const config = supabaseConfig();
  if (!config) return null;
  const db = createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) },
  });
  return (name, args) => db.rpc(name, args);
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
