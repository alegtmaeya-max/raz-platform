export type CourseInterest = { course_id: string; slug: string; title: string; created_at: string; open_offering_id: string | null };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseInterests(value: unknown): CourseInterest[] {
  if (!Array.isArray(value) || value.length > 30) return [];
  return value.flatMap((row) => {
    if (!row || typeof row !== 'object') return [];
    const r = row as Record<string, unknown>;
    return typeof r.course_id === 'string' && uuid.test(r.course_id) && typeof r.slug === 'string' && typeof r.title === 'string' && typeof r.created_at === 'string'
      && (r.open_offering_id === null || (typeof r.open_offering_id === 'string' && uuid.test(r.open_offering_id)))
      ? [{ course_id: r.course_id, slug: r.slug, title: r.title, created_at: r.created_at, open_offering_id: r.open_offering_id as string | null }] : [];
  });
}

