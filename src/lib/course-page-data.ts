// What the public course page shows beyond the catalog read (package 12b-3): FAQ, a short description per session, and the certificate
// conditions that really apply to the selected batch. Anything malformed is dropped: the section is simply not shown.
export type CoursePageExtras = {
  faq: Array<{ q: string; a: string }>;
  descriptions: Record<string, string>;
  certificate: { attendance_bps: number; assessments: boolean; assignments: boolean } | null;
};
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const MAX_FAQ = 8;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, min: number, max: number): value is string => typeof value === 'string' && [...value.trim()].length >= min && [...value].length <= max;

export function parseCoursePageExtras(data: unknown): CoursePageExtras | null {
  if (!record(data)) return null;
  const faq = Array.isArray(data.faq) ? data.faq.slice(0, MAX_FAQ).flatMap((item) => record(item) && text(item.q, 3, 160) && text(item.a, 3, 1000) ? [{ q: item.q.trim(), a: item.a.trim() }] : []) : [];
  const descriptions: Record<string, string> = {};
  if (record(data.descriptions)) for (const [id, value] of Object.entries(data.descriptions).slice(0, 50)) if (uuid.test(id) && text(value, 3, 300)) descriptions[id] = value.trim();
  const c = data.certificate;
  const certificate = record(c) && Number.isInteger(c.attendance_bps) && (c.attendance_bps as number) >= 0 && (c.attendance_bps as number) <= 10000
    && typeof c.assessments === 'boolean' && typeof c.assignments === 'boolean'
    ? { attendance_bps: c.attendance_bps as number, assessments: c.assessments, assignments: c.assignments } : null;
  return { faq, descriptions, certificate };
}
