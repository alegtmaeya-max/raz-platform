import { UUID_PATTERN } from '@/lib/training/validation';
import { csvCell } from '@/lib/product/report';
import { ROLE_LABELS, isStaffRole } from '@/lib/access/types';

export const LEARNER_PAGE_SIZE = 25;
export const LEARNER_EXPORT_CAP = 5000;
/** «موظف، مدرب» for a staff member who is also enrolled; empty for an ordinary trainee. */
export const staffRolesLabel = (roles: readonly string[] | null | undefined): string => (roles ?? []).map(role => (isStaffRole(role) ? ROLE_LABELS[role] : role)).join('، ');
export const ENROLLMENT_LABELS: Record<string, string> = { pending: 'بانتظار التأكيد', active: 'نشط', completed: 'أتمّ الدورة', cancelled: 'ملغى' };
export const ENROLLMENT_STATUS_OPTIONS: Array<[string, string]> = [['', 'كل الحالات'], ['pending', 'بانتظار التأكيد'], ['active', 'نشط'], ['completed', 'أتمّ الدورة'], ['cancelled', 'ملغى'], ['archived', 'الحسابات المؤرشفة']];
export type LearnerSearch = { q: string; course: string; offering: string; status: string; cursor: { name: string; id: string } | null };
type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';

/** The cursor is the last row shown: {name,id}. Anything that does not decode to exactly that is ignored (back to the first page). */
export function decodeCursor(raw: string): LearnerSearch['cursor'] {
  if (!raw || raw.length > 600) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { n?: unknown; i?: unknown };
    return typeof value.n === 'string' && value.n.length <= 300 && typeof value.i === 'string' && UUID_PATTERN.test(value.i) ? { name: value.n, id: value.i } : null;
  } catch { return null; }
}
export const encodeCursor = (cursor: { name: string; id: string }) => Buffer.from(JSON.stringify({ n: cursor.name, i: cursor.id }), 'utf8').toString('base64url');

export function parseLearnerSearch(params: Params): LearnerSearch {
  const course = one(params.course), offering = one(params.offering), status = one(params.status);
  return {
    q: one(params.q).trim().slice(0, 160),
    course: UUID_PATTERN.test(course) ? course : '',
    offering: UUID_PATTERN.test(offering) ? offering : '',
    status: ENROLLMENT_STATUS_OPTIONS.some(([value]) => value === status) ? status : '',
    cursor: decodeCursor(one(params.c)),
  };
}
export function learnerHref(search: Partial<LearnerSearch>, path = '/admin/learners'): string {
  const query = new URLSearchParams();
  if (search.q) query.set('q', search.q);
  if (search.course) query.set('course', search.course);
  if (search.offering) query.set('offering', search.offering);
  if (search.status) query.set('status', search.status);
  if (search.cursor) query.set('c', encodeCursor(search.cursor));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

export type LearnerExportRow = { staff_roles?: string[]; full_name: string | null; email: string | null; phone: string | null; status: string; created_at: string; last_sign_in_at: string | null; enrollments: number; certificates: number };
/** UTF-8 with a byte-order mark (Excel), every cell quoted, formula prefixes neutralised by csvCell. */
export function learnersCsv(rows: LearnerExportRow[], truncatedFrom?: number): string {
  const header = ['نوع الحساب', 'الاسم', 'البريد الإلكتروني', 'رقم الجوال', 'حالة الحساب', 'تاريخ التسجيل في المنصة', 'آخر دخول', 'عدد التسجيلات', 'الشهادات الصادرة'];
  const lines = rows.map(r => [staffRolesLabel(r.staff_roles) ? `فريق العمل: ${staffRolesLabel(r.staff_roles)}` : 'متدرب', r.full_name ?? '', r.email ?? '', r.phone ?? '', r.status === 'active' ? 'نشط' : 'معطّل', r.created_at?.slice(0, 10) ?? '', r.last_sign_in_at?.slice(0, 10) ?? '', r.enrollments, r.certificates]);
  // The cap is never silent: a last line says how many rows exist and that the file stops at the cap.
  const note = truncatedFrom && truncatedFrom > rows.length ? [[`تنبيه: الملف مقتطع عند ${rows.length} صف من أصل ${truncatedFrom}. ضيّق التصفية ثم صدّر مرة أخرى.`]] : [];
  return '﻿' + [header, ...lines, ...note].map(line => line.map(cell => csvCell(cell ?? '')).join(',')).join('\r\n') + '\r\n';
}
