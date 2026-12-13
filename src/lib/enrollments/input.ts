import { UUID_PATTERN } from '@/lib/training/validation';
import { csvCell } from '@/lib/product/report';
import { ENROLLMENT_LABELS } from '@/lib/learners/input';
import { PHASE_LABELS, REGISTRATION_LABELS, type OfferingPhase, type RegistrationState } from './rules';

export const DASHBOARD_PAGE = 25;
export const DASHBOARD_MAX = 200;
export const DASHBOARD_EXPORT_CAP = 2000;
export const STATUS_OPTIONS: Array<[string, string]> = [['', 'كل الحالات'], ['upcoming', 'قادمة'], ['open', 'مفتوحة للتسجيل'], ['running', 'جارية'], ['ended', 'منتهية'], ['draft', 'المسودات']];
export const QUICK_OPTIONS = ['open', 'closing72', 'full', 'starting7'] as const;
const QUICK_LABELS: Record<string, string> = { open: 'مفتوحة للتسجيل الآن', closing72: 'تُغلق خلال ٧٢ ساعة', full: 'مكتملة المقاعد', starting7: 'تبدأ خلال ٧ أيام' };
export const quickLabel = (quick: string) => QUICK_LABELS[quick] ?? '';

export type DashboardSearch = { q: string; status: string; course: string; trainer: string; from: string; to: string; quick: string; n: number };
type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? '';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string) => DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

export function parseDashboardSearch(params: Params): DashboardSearch {
  const status = one(params.status), quick = one(params.quick), from = one(params.from), to = one(params.to);
  const rawN = Number.parseInt(one(params.n), 10);
  const n = Number.isFinite(rawN) ? Math.min(DASHBOARD_MAX, Math.max(DASHBOARD_PAGE, Math.ceil(rawN / DASHBOARD_PAGE) * DASHBOARD_PAGE)) : DASHBOARD_PAGE;
  const fromOk = validDate(from) ? from : '';
  const toOk = validDate(to) && (!fromOk || to >= fromOk) ? to : '';
  return {
    q: one(params.q).trim().slice(0, 160),
    status: STATUS_OPTIONS.some(([value]) => value === status) ? status : '',
    course: UUID_PATTERN.test(one(params.course)) ? one(params.course) : '',
    trainer: UUID_PATTERN.test(one(params.trainer)) ? one(params.trainer) : '',
    from: fromOk, to: toOk,
    quick: (QUICK_OPTIONS as readonly string[]).includes(quick) ? quick : '',
    n,
  };
}
export function dashboardHref(search: Partial<DashboardSearch>, path = '/admin/enrollments'): string {
  const query = new URLSearchParams();
  for (const key of ['q', 'status', 'course', 'trainer', 'from', 'to', 'quick'] as const) if (search[key]) query.set(key, search[key] as string);
  if (search.n && search.n > DASHBOARD_PAGE) query.set('n', String(search.n));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
/** The arguments of enrollment_dashboard / enrollment_dashboard_export for a parsed search. */
export const dashboardArgs = (search: DashboardSearch) => ({
  search_text: search.q, status_filter: search.status, course_filter: search.course || null, trainer_filter: search.trainer || null,
  from_date: search.from || null, to_date: search.to || null, quick_filter: search.quick,
});

export type DashboardRow = {
  id: string; course_id: string; course_title: string; starts_at: string; ends_at: string; status: string; phase: OfferingPhase;
  registration_opens_at: string | null; registration_closes_at: string | null; capacity: number; occupied: number; remaining: number; occupancy_percent: number | null;
  registration_state: RegistrationState; pending: number; active: number; completed: number; cancelled: number; attendance_percent: number | null;
  sessions_total: number; sessions_delivered: number; certificates: number; rating_average: number | null; rating_responses: number; trainers: string; trainer_count: number;
};

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' }) : '');
const time = (value: string | null) => (value ? new Date(value).toLocaleString('en-CA', { timeZone: 'Asia/Riyadh', hour12: false }).replace(',', '') : '');
const num = (value: number | null | undefined) => (value === null || value === undefined ? '' : value);

/** UTF-8 with a byte-order mark (Excel); every cell quoted, formula prefixes neutralised by csvCell. A last line says when the cap left rows out. */
export function dashboardCsv(rows: DashboardRow[], totalRows?: number): string {
  const header = ['الدورة', 'المدرب', 'البداية', 'النهاية', 'حالة الدفعة', 'السعة', 'المشغول', 'المتبقي', 'نسبة الإشغال %', 'حالة التسجيل', 'يُفتح التسجيل', 'يُغلق التسجيل',
    'نشط', 'مكتمل', 'ملغى', 'بانتظار التأكيد', 'جلسات مقدَّمة', 'جلسات إجمالي', 'متوسط الحضور %', 'شهادات صادرة'];
  const lines = rows.map(r => [r.course_title, r.trainers, time(r.starts_at), time(r.ends_at), PHASE_LABELS[r.phase] ?? r.phase, r.capacity, r.occupied, r.remaining,
    num(r.occupancy_percent), REGISTRATION_LABELS[r.registration_state] ?? r.registration_state, time(r.registration_opens_at), time(r.registration_closes_at),
    r.active, r.completed, r.cancelled, r.pending, r.sessions_delivered, r.sessions_total, num(r.attendance_percent), r.certificates]);
  const note = totalRows && totalRows > rows.length ? [[`تنبيه: الملف مقتطع عند ${rows.length} صفًا من أصل ${totalRows}. ضيّق التصفية ثم صدّر مرة أخرى.`]] : [];
  return '﻿' + [header, ...lines, ...note].map(line => line.map(cell => csvCell(cell ?? '')).join(',')).join('\r\n') + '\r\n';
}

export const REASON_LABELS: Record<string, string> = {
  unavailable: 'لا بيانات', enrollment_not_active: 'التسجيل غير نشط', offering_not_ended: 'الدفعة لم تنتهِ بعد', stale_attendance: 'سجل حضور يحتاج مراجعة',
  attendance: 'لم يبلغ حد الحضور', assessments: 'اختبارات لم تُجتز', assignments: 'واجبات لم تُجتز',
};

export type ReportRosterRow = {
  enrollment_id: string; learner_id: string; full_name: string | null; email: string | null; phone: string | null; created_at: string; status: string;
  attendance_percent: number | null; assignments_done: number; assessments_done: number; eligible: boolean; reasons: string[];
  certificate: { id: string; issued_at: string; verification_code: string } | null;
};
export type OfferingReport = {
  generated_at: string;
  offering: { id: string; course_id: string; course_title: string; starts_at: string; ends_at: string; status: string; phase: OfferingPhase; registration_opens_at: string | null;
    registration_closes_at: string | null; capacity: number; occupied: number; remaining: number; occupancy_percent: number | null; registration_state: RegistrationState;
    trainers: string; sessions_total: number; sessions_delivered: number };
  summary: { pending: number; active: number; completed: number; cancelled: number; assignments_done: number; assignments_expected: number; assignments_total: number;
    assessments_done: number; assessments_expected: number; assessments_total: number; eligible: number; certificates_issued: number; attendance_percent: number | null;
    rating_average: number | null; rating_responses: number };
  curve: Array<{ day: string; count: number }>;
  roster: ReportRosterRow[];
  roster_truncated: boolean;
};

export function reportCsv(report: OfferingReport): string {
  const header = ['الاسم', 'البريد الإلكتروني', 'رقم الجوال', 'تاريخ التسجيل', 'حالة التسجيل', 'نسبة الحضور %', 'واجبات منجزة', 'اختبارات منجزة',
    'مؤهل للشهادة', 'سبب عدم الأهلية', 'الشهادة', 'رمز التحقق'];
  const total = report.summary;
  const lines = report.roster.map(r => [r.full_name ?? '', r.email ?? '', r.phone ?? '', day(r.created_at), ENROLLMENT_LABELS[r.status] ?? r.status, num(r.attendance_percent),
    `${r.assignments_done}/${total.assignments_total}`, `${r.assessments_done}/${total.assessments_total}`, r.eligible ? 'نعم' : 'لا',
    r.eligible ? '' : r.reasons.map(code => REASON_LABELS[code] ?? code).join('، '), r.certificate ? `صادرة ${day(r.certificate.issued_at)}` : '', r.certificate?.verification_code ?? '']);
  const note = report.roster_truncated ? [[`تنبيه: الكشف مقتطع عند ${report.roster.length} صفًا.`]] : [];
  return '﻿' + [header, ...lines, ...note].map(line => line.map(cell => csvCell(cell ?? '')).join(',')).join('\r\n') + '\r\n';
}
