import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { supabaseConfig } from '@/lib/config';
import { parseCoursePageExtras, type CoursePageExtras } from '@/lib/course-page-data';

export type { CoursePageExtras };

/** Null when the database does not have the 12b-3 function yet or the read fails: the page then shows what it showed before. */
export async function loadCoursePageExtras(slug: string, offeringId: string | null): Promise<CoursePageExtras | null> {
  const config = supabaseConfig();
  if (!config) return null;
  try {
    const db = createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) } });
    const { data, error } = await db.rpc('training_course_page_extras', { course_slug: slug, selected_offering: offeringId });
    return error ? null : parseCoursePageExtras(data);
  } catch { return null; }
}
