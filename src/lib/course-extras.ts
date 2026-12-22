import 'server-only';
import { unstable_cache } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { supabaseConfig } from '@/lib/config';
import { isCoverPath } from '@/lib/course-covers';

// Public figures shown on catalog cards and course pages (package 12b-1): cover, duration, scarce seats, and the rating from 5 answers.
export type CourseExtras = {
  cover_path: string | null; sessions: number | null; hours: number | null; seats_left: number | null;
  rating: { average: number; count: number } | null;
};
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const whole = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
const decimal = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

/** Anything malformed becomes «no figure»: the card simply shows less, it never breaks. */
export function parseExtras(data: unknown): Record<string, CourseExtras> {
  const out: Record<string, CourseExtras> = {};
  if (!record(data)) return out;
  for (const [id, raw] of Object.entries(data).slice(0, 50)) {
    if (!record(raw)) continue;
    const rating = record(raw.rating) && decimal(raw.rating.average) !== null && whole(raw.rating.count) !== null && whole(raw.rating.count)! >= 5
      && decimal(raw.rating.average)! >= 1 && decimal(raw.rating.average)! <= 5 ? { average: raw.rating.average as number, count: raw.rating.count as number } : null;
    out[id] = { cover_path: isCoverPath(raw.cover_path) ? raw.cover_path : null, sessions: whole(raw.sessions), hours: decimal(raw.hours),
      seats_left: whole(raw.seats_left), rating };
  }
  return out;
}

async function fetchExtras(idsKey: string): Promise<Record<string, CourseExtras>> {
  const config = supabaseConfig();
  if (!config) return {};
  try {
    const db = createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) } });
    const { data, error } = await db.rpc('training_course_extras', { course_ids: idsKey.split(',') });
    return error ? {} : parseExtras(data);
  } catch { return {}; }
}
const cached = unstable_cache(fetchExtras, ['course-extras'], { revalidate: 60, tags: ['catalog'] });

export async function loadCourseExtras(courseIds: string[]): Promise<Record<string, CourseExtras>> {
  const ids = [...new Set(courseIds)].filter(id => /^[0-9a-f-]{36}$/i.test(id)).sort().slice(0, 50);
  return ids.length ? cached(ids.join(',')) : {};
}
