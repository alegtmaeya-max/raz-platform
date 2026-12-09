/**
 * One source for the date and time rules of the training forms. The interface (validateTrainingInput, the date field) and the server action
 * (parseTrainingChange) both read these functions, so a rule is written once. Values are Makkah wall-clock strings «YYYY-MM-DDTHH:mm» unless a
 * function says it takes an instant (milliseconds).
 */
export const MINUTE = 60_000;
export const STEP_MINUTES = 15;
export const DEFAULT_SESSION_MINUTES = 60;
const MAKKAH_OFFSET_MS = 3 * 60 * 60 * 1000;
const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Makkah wall-clock string to the real instant (Makkah is UTC+3 all year). Null when the text is not a real date. */
export function localToInstant(local: string): number | null {
  const match = LOCAL_PATTERN.exec(local);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number) as [number, number, number, number, number, number];
  const utc = Date.UTC(y, mo - 1, d, h, mi);
  const back = new Date(utc);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h || back.getUTCMinutes() !== mi) return null;
  return utc - MAKKAH_OFFSET_MS;
}
export function instantToLocal(instant: number): string {
  return new Date(instant + MAKKAH_OFFSET_MS).toISOString().slice(0, 16);
}
/** Round a Makkah wall-clock time up to the next step (default 15 minutes). A time already on the step stays. */
export function roundUpToStep(local: string, step = STEP_MINUTES): string {
  const instant = localToInstant(local);
  if (instant === null) return local;
  const size = step * MINUTE;
  return instantToLocal(Math.ceil((instant + MAKKAH_OFFSET_MS) / size) * size - MAKKAH_OFFSET_MS);
}
export function addMinutes(local: string, minutes: number): string {
  const instant = localToInstant(local);
  return instant === null ? '' : instantToLocal(instant + minutes * MINUTE);
}
export function minutesBetween(from: string, to: string): number | null {
  const a = localToInstant(from), b = localToInstant(to);
  return a === null || b === null ? null : Math.round((b - a) / MINUTE);
}

/** «الثلاثاء 15 ديسمبر، 5:00 م» for a Makkah wall-clock string. Empty for text that is not a date. */
export function formatMakkahArabic(local: string): string {
  const instant = localToInstant(local);
  if (instant === null) return '';
  return formatInstantArabic(instant);
}
export function formatInstantArabic(instant: number, withYear = false): string {
  const parts = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: 'Asia/Riyadh', weekday: 'long', day: 'numeric', month: 'long', year: withYear ? 'numeric' : undefined, hour: 'numeric', minute: '2-digit', hour12: true,
  }).formatToParts(new Date(instant));
  const pick = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${pick('weekday')} ${pick('day')} ${pick('month')}${withYear ? ` ${pick('year')}` : ''}، ${pick('hour')}:${pick('minute')} ${pick('dayPeriod')}`;
}
export function formatIsoArabic(iso: string): string {
  const instant = Date.parse(iso);
  return Number.isFinite(instant) ? formatInstantArabic(instant, true) : '';
}

/**
 * When the start moves, the end moves by the same amount, unless the user has set the end by hand.
 * Returns the end to show; keeps the current one when it cannot be computed.
 */
export function followEnd(previousStart: string, nextStart: string, currentEnd: string, endEditedByHand: boolean): string {
  if (endEditedByHand || !currentEnd || !previousStart) return currentEnd;
  // While a date is typed digit by digit the year passes through 0001, 0020, 0209…; those intermediate dates must not move the end.
  if (!plausibleLocal(nextStart)) return currentEnd;
  if (!plausibleLocal(previousStart)) return addMinutes(nextStart, DEFAULT_SESSION_MINUTES) || currentEnd;
  const delta = minutesBetween(previousStart, nextStart);
  if (delta === null) return currentEnd;
  return addMinutes(currentEnd, delta) || currentEnd;
}
/** A date a person could mean: a real date whose year is 2000–2199 (not the 0001 or 0209 a half-typed year passes through). */
export function plausibleLocal(local: string): boolean {
  const instant = localToInstant(local);
  if (instant === null) return false;
  const year = new Date(instant + MAKKAH_OFFSET_MS).getUTCFullYear();
  return year >= 2000 && year <= 2199;
}
const arabicParts = (instant: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', ...options }).formatToParts(new Date(instant));
const part = (parts: Intl.DateTimeFormatPart[], type: string) => parts.find(item => item.type === type)?.value ?? '';
/** «الأربعاء 9 ديسمبر 2026»: the whole date with weekday and year, never a numeric dd/mm that reads two ways. */
export function formatDateArabic(local: string): string {
  const instant = localToInstant(local);
  if (instant === null) return '';
  const parts = arabicParts(instant, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return `${part(parts, 'weekday')} ${part(parts, 'day')} ${part(parts, 'month')} ${part(parts, 'year')}`;
}
/** «الوقت الآن بتوقيت مكة: الأربعاء 2:29 م» */
export function nowMakkahLine(nowInstant: number): string {
  const parts = arabicParts(nowInstant, { weekday: 'long', hour: 'numeric', minute: '2-digit', hour12: true });
  return `الوقت الآن بتوقيت مكة: ${part(parts, 'weekday')} ${part(parts, 'hour')}:${part(parts, 'minute')} ${part(parts, 'dayPeriod')}`;
}
/** «هذا الوقت مضى (اليوم 9:00 ص، قبل 5 ساعات)», or an empty string when the time is still ahead (or not a date). */
export function pastTimeNote(local: string, nowInstant: number): string {
  const instant = localToInstant(local);
  if (instant === null || instant > nowInstant) return '';
  const day = (value: number) => instantToLocal(value).slice(0, 10);
  const dayGap = Math.round((Date.parse(`${day(nowInstant)}T00:00:00Z`) - Date.parse(`${day(instant)}T00:00:00Z`)) / 86_400_000);
  const parts = arabicParts(instant, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true });
  const clock = `${part(parts, 'hour')}:${part(parts, 'minute')} ${part(parts, 'dayPeriod')}`;
  const when = dayGap === 0 ? 'اليوم' : dayGap === 1 ? 'أمس' : `${part(parts, 'weekday')} ${part(parts, 'day')} ${part(parts, 'month')}`;
  const minutes = Math.max(1, Math.round((nowInstant - instant) / MINUTE));
  const unit = (count: number, one: string, two: string, few: string, many: string) => count === 1 ? one : count === 2 ? two : `${count} ${count <= 10 ? few : many}`;
  const ago = minutes < 60 ? `قبل ${unit(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`
    : minutes < 1440 ? `قبل ${unit(Math.floor(minutes / 60), 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}`
      : `قبل ${unit(Math.floor(minutes / 1440), 'يوم', 'يومين', 'أيام', 'يومًا')}`;
  return `هذا الوقت مضى (${when} ${clock}، ${ago})`;
}
/** Defaults for a new session: it starts with the offering and lasts one hour. */
export function sessionDefaults(offeringStart: string, minutes = DEFAULT_SESSION_MINUTES) {
  return { starts_at: offeringStart, ends_at: offeringStart ? addMinutes(offeringStart, minutes) : '' };
}
/** The end of a new session is the start plus one hour, whenever the start is filled in and the end is not. */
export function sessionEndFor(start: string, minutes = DEFAULT_SESSION_MINUTES) {
  return start ? addMinutes(start, minutes) : '';
}
/** Defaults for a new offering's registration window: opens now, closes when the offering starts. */
export function registrationDefaults(nowInstant: number, offeringStart: string) {
  return { registration_opens_at: roundUpToStep(instantToLocal(nowInstant)), registration_closes_at: offeringStart };
}

type Instants = { starts?: number | null; ends?: number | null; opens?: number | null; closes?: number | null };
export type RuleErrors = Partial<Record<'starts_at' | 'ends_at' | 'registration_opens_at' | 'registration_closes_at', string>>;
const text = (instant: number) => formatInstantArabic(instant);
/**
 * The relations between an offering's four dates. Used by the form (message under each field) and by the server action (first message).
 * `registrationRequired` is false for a new offering whose registration fields are left to the defaults.
 */
export function offeringDateErrors({ starts, ends, opens, closes }: Instants): RuleErrors {
  const errors: RuleErrors = {};
  if (starts != null && ends != null && ends <= starts) {
    errors.starts_at = `البداية (${text(starts)}) يجب أن تسبق النهاية (${text(ends)}).`;
    errors.ends_at = `النهاية يجب أن تكون بعد بداية الدفعة (${text(starts)}) بدقيقة على الأقل.`;
  }
  if (opens != null && closes != null && opens >= closes) {
    errors.registration_opens_at = `فتح التسجيل يجب أن يسبق إغلاقه (${text(closes)}).`;
    errors.registration_closes_at = `إغلاق التسجيل يجب أن يكون بعد فتحه (${text(opens)}).`;
  }
  if (closes != null && starts != null && closes > starts) {
    errors.registration_closes_at = `نهاية التسجيل يجب أن تكون قبل بداية الدفعة أو عندها (${text(starts)}).`;
  }
  return errors;
}
/** The first sentence that tells a user which session does not fit the new dates and how to fix it. Null when every session fits. */
export function sessionOutsideMessage(sessions: { title: string; starts_at: string; ends_at: string; active?: boolean }[], starts: number | null, ends: number | null) {
  if (starts === null || ends === null) return null;
  const outside = sessions.filter(session => session.active !== false)
    .filter(session => Date.parse(session.starts_at) < starts || Date.parse(session.ends_at) > ends)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0];
  if (!outside) return null;
  return `الجلسة «${outside.title}» (${text(Date.parse(outside.starts_at))} – ${text(Date.parse(outside.ends_at))}) تقع خارج موعد الدفعة الجديد. اختر «انقل الجلسات بنفس الفارق»، أو عدّل موعد الجلسة أولًا.`;
}
/** Does a session overlap another one of the same offering? Names the other session so it can be moved. */
export function overlapMessage(candidate: { starts: number; ends: number; id?: string }, others: { id: string; title: string; starts_at: string; ends_at: string; active?: boolean }[]) {
  const clash = others.filter(other => other.active !== false && other.id !== candidate.id)
    .find(other => candidate.starts < Date.parse(other.ends_at) && Date.parse(other.starts_at) < candidate.ends);
  return clash ? `تتداخل مع الجلسة «${clash.title}» (${text(Date.parse(clash.starts_at))} – ${text(Date.parse(clash.ends_at))}). عدّل أحد الموعدين.` : null;
}

/** Default window for an activity that opens now (rounded up to the next quarter hour) and closes after `days` days. Call it on the server so the page and the browser agree. */
export function windowDefaults(days: number, nowInstant = Date.now()) {
  const start = roundUpToStep(instantToLocal(nowInstant));
  return { start, end: addMinutes(start, days * 24 * 60) };
}
