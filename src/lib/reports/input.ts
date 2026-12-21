import { UUID_PATTERN } from '@/lib/training/validation';
import { csvCell } from '@/lib/product/report';
import { staffRolesLabel } from '@/lib/learners/input';

// Search and CSV helpers for the two reports (package 10c-3). The numbers come from the database; this only parses the URL and writes the file.

export const DEFAULT_PERIOD_DAYS = 90;
export const MAX_PERIOD_DAYS = 366;
export type TrainersSearch = { from: string; to: string; trainer: string; idle: boolean };
type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string) => DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
const DAY = 86_400_000;

/** The calendar date in Makkah, `offset` days away. */
export function makkahDay(now: Date, offset = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(now.getTime() + offset * DAY));
}
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** Defaults to the last 90 days. An unreadable, reversed or too long period falls back to the default or is cut to 366 days; the database refuses anything else. */
export function parseTrainersSearch(params: Params, now = new Date()): TrainersSearch {
  const today = makkahDay(now);
  let to = validDate(one(params.to)) ? one(params.to) : today;
  let from = validDate(one(params.from)) ? one(params.from) : makkahDay(new Date(Date.parse(`${to}T12:00:00Z`)), -(DEFAULT_PERIOD_DAYS - 1));
  if (from > to) { to = today; from = makkahDay(now, -(DEFAULT_PERIOD_DAYS - 1)); }
  if (daysBetween(from, to) > MAX_PERIOD_DAYS) from = makkahDay(new Date(Date.parse(`${to}T12:00:00Z`)), -MAX_PERIOD_DAYS);
  const trainer = one(params.trainer);
  return { from, to, trainer: UUID_PATTERN.test(trainer) ? trainer : '', idle: one(params.idle) === '1' };
}
export function trainersHref(search: TrainersSearch, path = '/admin/reports/trainers'): string {
  const query = new URLSearchParams({ from: search.from, to: search.to });
  if (search.trainer) query.set('trainer', search.trainer);
  if (search.idle) query.set('idle', '1');
  return `${path}?${query}`;
}

const pct = (value: number | null | undefined) => (value == null ? '' : String(value));
export type TrainerReportRow = { display_name: string; active: boolean; offerings: number; running: number; delivered: number; undelivered: number; not_ended: number;
  attendance_percent: number | null; rating_average: number | null; rating_count: number; pending: number; oldest_pending: string | null };
/** UTF-8 with a byte-order mark (Excel), every cell quoted, formula prefixes neutralised by csvCell. One row per trainer. */
export function trainersCsv(rows: TrainerReportRow[], period: { from: string; to: string }, truncatedFrom?: number): string {
  const header = ['المدرب', 'الحالة', 'من', 'إلى', 'الدفعات في الفترة', 'منها جارية', 'جلسات قُدّمت', 'جلسات لم تُقدَّم', 'جلسات لم يُسجَّل إنهاؤها',
    'حضور متدربي دفعاته حتى نهاية الفترة %', 'متوسط التقييم', 'عدد التقييمات', 'بانتظار التصحيح', 'أقدم تسليم بانتظار التصحيح'];
  const lines = rows.map(r => [r.display_name, r.active ? 'نشط' : 'غير نشط', period.from, period.to, r.offerings, r.running, r.delivered, r.undelivered, r.not_ended,
    pct(r.attendance_percent), pct(r.rating_average), r.rating_count, r.pending, r.oldest_pending ?? '']);
  const note = truncatedFrom && truncatedFrom > rows.length ? [[`تنبيه: الملف مقتطع عند ${rows.length} مدربًا من أصل ${truncatedFrom}. اختر مدربًا أو ضيّق الفترة.`]] : [];
  return '\ufeff' + [header, ...lines, ...note].map(line => line.map(cell => csvCell(cell ?? '')).join(',')).join('\r\n') + '\r\n';
}

export type LearnerReportRow = { staff_roles?: string[]; full_name: string | null; email: string | null; phone: string | null; status: string; enrollments: number;
  attendance_percent: number | null; tasks_done: number; tasks_expected: number; certificates: number; ended: number; eligible: number; in_progress: number };
export const accountStatusLabel = (status: string) => (status === 'active' ? 'نشط' : status === 'archived' ? 'مؤرشف' : 'معطّل');
export function learnersReportCsv(rows: LearnerReportRow[], truncatedFrom?: number): string {
  const header = ['نوع الحساب', 'الاسم', 'البريد الإلكتروني', 'رقم الجوال', 'حالة الحساب', 'التسجيلات (غير الملغاة)', 'الحضور الكلي %', 'واجبات واختبارات منجزة', 'المطلوب منها',
    'شهادات صادرة', 'دفعات منتهية', 'مؤهل في', 'قيد الدراسة'];
  const lines = rows.map(r => [staffRolesLabel(r.staff_roles) ? `فريق العمل: ${staffRolesLabel(r.staff_roles)}` : 'متدرب', r.full_name ?? '', r.email ?? '', r.phone ?? '', accountStatusLabel(r.status),
    r.enrollments, pct(r.attendance_percent), r.tasks_done, r.tasks_expected, r.certificates, r.ended, r.eligible, r.in_progress]);
  const note = truncatedFrom && truncatedFrom > rows.length ? [[`تنبيه: الملف مقتطع عند ${rows.length} صف من أصل ${truncatedFrom}. ضيّق التصفية ثم صدّر مرة أخرى.`]] : [];
  return '\ufeff' + [header, ...lines, ...note].map(line => line.map(cell => csvCell(cell ?? '')).join(',')).join('\r\n') + '\r\n';
}
