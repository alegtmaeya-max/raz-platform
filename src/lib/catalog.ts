import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { supabaseConfig } from '@/lib/config';
import { loadCourse, loadCourses, publicCatalogSource, type CatalogSource } from '@/lib/catalog-data';

export type { Course, Offering } from '@/lib/catalog-data';

function publicSource(): CatalogSource | null {
  const config = supabaseConfig();
  if (!config) return null;
  const db = createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) },
  });
  return publicCatalogSource(() => db.rpc('training_catalog'));
}

export function getCourses() {
  return loadCourses(publicSource);
}

export function getCourse(slug: string) {
  return loadCourse(publicSource, slug);
}
