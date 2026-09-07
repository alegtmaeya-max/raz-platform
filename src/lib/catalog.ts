import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { supabaseConfig } from '@/lib/config';
import { loadCourse, loadCourses, type CatalogSource, type Course, type Offering } from '@/lib/catalog-data';

export type { Course, Offering } from '@/lib/catalog-data';

function publicSource(): CatalogSource | null {
  const config = supabaseConfig();
  if (!config) return null;
  const db = createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) },
  });
  return {
    courses: () => db.from('courses').select('id,slug,title,summary,outcomes')
      .eq('status', 'published').order('created_at', { ascending: false }).returns<Course[]>(),
    course: (slug) => db.from('courses').select('id,slug,title,summary,outcomes')
      .eq('slug', slug).eq('status', 'published').maybeSingle<Course>(),
    offerings: (courseId, from) => db.from('offerings').select('id,starts_at,ends_at,price_halalas,delivery_mode')
      .eq('course_id', courseId).eq('status', 'published').gte('starts_at', from).order('starts_at').returns<Offering[]>(),
  };
}

export function getCourses() {
  return loadCourses(publicSource);
}

export function getCourse(slug: string) {
  return loadCourse(publicSource, slug);
}
