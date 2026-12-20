/**
 * Registration rules shared by the dashboard, the reports and the live countdown. The database holds the same rules
 * (private.registration_state / offering_phase / occupancy_percent); tests/enrollment-rules.test.ts checks both against one table of cases.
 */
export type RegistrationState = 'unpublished' | 'not_open' | 'open' | 'full' | 'closed';
export type OfferingPhase = 'draft' | 'archived' | 'upcoming' | 'running' | 'ended';

export type StateInput = { status: string; opens: string | null; closes: string | null; capacity: number; occupied: number; now: Date };

/** The instant registration closes is already closed (closes <= now), like the registration function. */
export function registrationState({ status, opens, closes, capacity, occupied, now }: StateInput): RegistrationState {
  if (status === 'draft') return 'unpublished';
  if (status !== 'published') return 'closed';
  if (!opens || !closes) return 'unpublished';
  const at = now.getTime();
  if (new Date(closes).getTime() <= at) return 'closed';
  if (new Date(opens).getTime() > at) return 'not_open';
  if (occupied >= capacity) return 'full';
  return 'open';
}

export function offeringPhase(status: string, starts: string, ends: string, now: Date): OfferingPhase {
  if (status === 'draft') return 'draft';
  if (status === 'archived') return 'archived';
  const at = now.getTime();
  if (new Date(ends).getTime() <= at) return 'ended';
  if (new Date(starts).getTime() <= at) return 'running';
  return 'upcoming';
}

/** Seats taken as a percentage with one decimal; null when the offering has no seats (never a division by zero). */
export function occupancyPercent(occupied: number, capacity: number): number | null {
  if (!Number.isFinite(capacity) || capacity <= 0) return null;
  return Math.round((1000 * occupied) / capacity) / 10;
}

const digits = (n: number) => n.toLocaleString('ar-SA-u-nu-latn');
function unit(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  return n >= 3 && n <= 10 ? `${digits(n)} ${few}` : `${digits(n)} ${many}`;
}
const days = (n: number) => unit(n, 'يوم', 'يومين', 'أيام', 'يومًا');
const hours = (n: number) => unit(n, 'ساعة', 'ساعتين', 'ساعات', 'ساعة');
const minutes = (n: number) => unit(n, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة');

/** «يومين و5 ساعات»: the two largest non-zero units, rounded down to the minute; «أقل من دقيقة» below one minute. */
export function formatRemaining(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 60000);
  if (total < 1) return 'أقل من دقيقة';
  const d = Math.floor(total / 1440), h = Math.floor((total % 1440) / 60), m = total % 60;
  const parts = d > 0 ? [days(d), h > 0 ? hours(h) : ''] : h > 0 ? [hours(h), m > 0 ? minutes(m) : ''] : [minutes(m)];
  return parts.filter(Boolean).join(' و');
}

export const REGISTRATION_LABELS: Record<RegistrationState, string> = {
  unpublished: 'غير منشورة', not_open: 'لم يُفتح بعد', open: 'مفتوح', full: 'مكتمل المقاعد', closed: 'مغلق',
};
export const PHASE_LABELS: Record<OfferingPhase, string> = { draft: 'مسودة', archived: 'مؤرشفة', upcoming: 'قادمة', running: 'جارية', ended: 'منتهية' };

/** The line shown under the registration state. Time comes from the server; the caller passes the corrected «now». */
export function registrationLine(input: StateInput): string {
  const state = registrationState(input);
  if (state === 'not_open' && input.opens) return `يُفتح بعد ${formatRemaining(new Date(input.opens).getTime() - input.now.getTime())}`;
  if (state === 'open' && input.closes) return `يُغلق بعد ${formatRemaining(new Date(input.closes).getTime() - input.now.getTime())}`;
  return REGISTRATION_LABELS[state];
}
