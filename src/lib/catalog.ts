import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { supabaseConfig } from '@/lib/config';

export type Course = { id: string; slug: string; title: string; summary: string; outcomes: string[] };
export type Offering = { id: string; starts_at: string; ends_at: string; price_halalas: number; delivery_mode: string };
function publicClient() {
  const config = supabaseConfig();
  return config ? createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) } }) : null;
}
export async function getCourses(): Promise<{ courses: Course[]; state: 'ready' | 'unconfigured' | 'error' }> {
  const db = publicClient();
  if (!db) return { courses: [], state: 'unconfigured' };
  try {
    const { data, error } = await db.from('courses').select('id,slug,title,summary,outcomes').eq('status', 'published').order('created_at', { ascending: false });
    return error ? { courses: [], state: 'error' } : { courses: data as Course[], state: 'ready' };
  } catch { return { courses: [], state: 'error' }; }
}
export async function getCourse(slug: string): Promise<{ course: Course | null; offerings: Offering[]; failed: boolean }> {
  const db = publicClient();
  if (!db) return { course: null, offerings: [], failed: false };
  const { data, error } = await db.from('courses').select('id,slug,title,summary,outcomes').eq('slug', slug).eq('status', 'published').maybeSingle();
  if (error) return { course: null, offerings: [], failed: true };
  if (!data) return { course: null, offerings: [], failed: false };
  const { data: offerings, error: offeringError } = await db.from('offerings').select('id,starts_at,ends_at,price_halalas,delivery_mode').eq('course_id', data.id).eq('status', 'published').gte('starts_at', new Date().toISOString()).order('starts_at');
  return { course: data as Course, offerings: offerings as Offering[] ?? [], failed: Boolean(offeringError) };
}
