import { formatNumber } from '@/lib/format/plural';

// Types and wording for the learner dashboard («دوراتي»). The numbers and the eligibility verdicts come from learner_dashboard(); nothing here
// decides who is eligible. The functions below only turn a date into words.

export type Task = { kind: 'assignment' | 'assessment'; id: string; title: string; due_at: string };
export type Check = { required?: boolean; passed: number; total: number; met: boolean };
export type CardData = {
  enrollment_id: string; offering_id: string; course_title: string; starts_at: string; ends_at: string; ended: boolean;
  attendance_percent: number | null; attendance_required_percent: number;
  assignments: { done: number; total: number }; assessments: { done: number; total: number };
  continue: Task | null;
  next_session: { id: string; title: string; starts_at: string; ends_at: string } | null;
  certificate: { certificate_id: string | null; eligible: boolean; offering_ended: boolean; reasons: string[];
    attendance: { status: 'pending' | 'met' | 'unmet'; stale: boolean }; assessments: Check; assignments: Check };
};
export type NextSession = { session_id: string; title: string; starts_at: string; ends_at: string; offering_id: string; enrollment_id: string; course_title: string;
  has_link: boolean; opens_at: string; url: string | null };
export type Deadline = Task & { offering_id: string; course_title: string };
export type OtherEnrollment = { id: string; status: string; offering_id: string; course_title: string; starts_at: string; ends_at: string };
export type Dashboard = { now: string; next_session: NextSession | null; enrollments: CardData[]; deadlines: Deadline[]; other: OtherEnrollment[] };

const DAY = 86_400_000;
const makkahDay = (value: number | string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date(value));
const dayNumber = (value: number | string) => Math.round(Date.parse(`${makkahDay(value)}T00:00:00Z`) / DAY);

/** «ينتهي اليوم» / «ينتهي غدًا» / «متبقٍ يومان» ... counted in Makkah calendar days, so «اليوم» means the date, not 24 hours. */
export function remaining(due: string, now: number): { label: string; tone: 'danger' | 'warning' | 'neutral' } {
  const days = dayNumber(due) - dayNumber(now);
  if (days <= 0) return { label: 'ينتهي اليوم', tone: 'danger' };
  if (days === 1) return { label: 'ينتهي غدًا', tone: 'warning' };
  const label = days === 2 ? 'متبقٍ يومان' : days <= 10 ? `متبقٍ ${formatNumber(days)} أيام` : `متبقٍ ${formatNumber(days)} يومًا`;
  return { label, tone: days <= 3 ? 'warning' : 'neutral' };
}

/** «بعد ٣ ساعات و١٥ دقيقة» for a future moment; null once it has passed. */
export function untilLabel(target: number, now: number): string | null {
  const minutes = Math.ceil((target - now) / 60_000);
  if (minutes <= 0) return null;
  if (minutes < 60) return minutes === 1 ? 'بعد دقيقة' : minutes === 2 ? 'بعد دقيقتين' : `بعد ${formatNumber(minutes)} ${minutes <= 10 ? 'دقائق' : 'دقيقة'}`;
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60), rest = minutes % 60;
  const part = (n: number, one: string, two: string, few: string, many: string) => n === 1 ? one : n === 2 ? two : `${formatNumber(n)} ${n <= 10 ? few : many}`;
  if (days > 0) return `بعد ${part(days, 'يوم', 'يومين', 'أيام', 'يومًا')}${hours ? ` و${part(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}` : ''}`;
  return `بعد ${part(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}${rest ? ` و${part(rest, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}` : ''}`;
}

export const JOIN_OPENS_MINUTES = 30; // the window of session_meeting_links (existing function); the dashboard only mirrors it

export function timeOnly(value: string) {
  return new Intl.DateTimeFormat('ar-SA', { timeStyle: 'short', timeZone: 'Asia/Riyadh', calendar: 'gregory' }).format(new Date(value));
}
export function dayAndTime(value: string) {
  return new Intl.DateTimeFormat('ar-SA', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh', calendar: 'gregory' }).format(new Date(value));
}

/** Where «تابع» leads: the assignment page, the learning page for a quiz, or the course page for the next session. */
export function continueHref(card: CardData): { href: string; label: string } | null {
  const task = card.continue;
  if (task?.kind === 'assignment') return { href: `/my-courses/${card.offering_id}/assignments/${task.id}`, label: task.title };
  if (task?.kind === 'assessment') return { href: `/my-courses/${card.offering_id}/learn`, label: task.title };
  if (card.next_session) return { href: `/my-courses/${card.offering_id}`, label: card.next_session.title };
  return null;
}

export type ChecklistItem = { key: string; ok: boolean | null; text: string };
/** The «what is left for your certificate» list, from the verdicts learner_dashboard() took from certificate_eligibility. */
export function certificateChecklist(card: CardData): ChecklistItem[] {
  const c = card.certificate, items: ChecklistItem[] = [];
  const percent = card.attendance_percent == null ? null : formatNumber(card.attendance_percent);
  const required = formatNumber(card.attendance_required_percent);
  if (c.attendance.stale) items.push({ key: 'attendance', ok: false, text: 'الحضور: تعديل موعد جلسة يحتاج تحديث تسجيل الحضور' });
  else items.push({ key: 'attendance', ok: c.attendance.status === 'pending' ? null : c.attendance.status === 'met',
    text: `الحضور ${percent ? `${percent}٪` : 'لم يُسجَّل بعد'} والمطلوب ${required}٪${c.attendance.status === 'pending' ? ' عند نهاية الدورة' : ''}` });
  if (c.assessments.required) items.push({ key: 'assessments', ok: c.assessments.met, text: `الاختبارات: نجحتَ في ${formatNumber(c.assessments.passed)} من ${formatNumber(c.assessments.total)}` });
  if (c.assignments.required) items.push({ key: 'assignments', ok: c.assignments.met, text: `الواجبات: اجتزتَ ${formatNumber(c.assignments.passed)} من ${formatNumber(c.assignments.total)}` });
  return items;
}
