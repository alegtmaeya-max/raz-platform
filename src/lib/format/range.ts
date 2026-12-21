// One compact date range for offerings, always on a single line, in Makkah time with the platform's Western digits (0–9).
//   same day   → «11 ديسمبر، 6:00–7:00 م»
//   same month → «11–17 ديسمبر 2026»      different months → «28 نوفمبر – 3 ديسمبر 2026»
//   the year is left out when it is the current year (in Makkah time); across two years both years are shown.
// The separator next to digits is the Arabic comma, never the middle dot (it reads like a dot or the Arabic zero).
import { DATE_LOCALE, NUMBER_LOCALE } from './locale';

const ZONE = 'Asia/Riyadh';
const LOCALE = DATE_LOCALE;
type Parts = { year: number; month: string; day: string; hour: string; minute: string; period: string; key: string };

const dateFormat = new Intl.DateTimeFormat(LOCALE, { timeZone: ZONE, year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const keyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

function parts(value: Date): Parts {
  const found: Record<string, string> = {};
  for (const part of dateFormat.formatToParts(value)) found[part.type] = part.value;
  const key = keyFormat.format(value); // 2026-12-11 in Makkah time, comparable and locale-independent
  return { year: Number(key.slice(0, 4)), month: found.month, day: found.day, hour: found.hour, minute: found.minute, period: found.dayPeriod ?? '', key };
}
const digits = (n: number) => n.toLocaleString(NUMBER_LOCALE, { useGrouping: false });
const clock = (p: Parts, withPeriod: boolean) => `${p.hour}:${p.minute}${withPeriod && p.period ? ` ${p.period}` : ''}`;

export function formatRange(start: string | Date, end?: string | Date | null, now: Date = new Date()): string {
  const from = new Date(start);
  if (Number.isNaN(from.getTime())) return '';
  const a = parts(from);
  const to = end ? new Date(end) : null;
  const b = to && !Number.isNaN(to.getTime()) ? parts(to) : null;
  const currentYear = Number(keyFormat.format(now).slice(0, 4));
  const yearOf = (p: Parts) => (p.year === currentYear ? '' : ` ${digits(p.year)}`);
  if (!b || b.key === a.key) {
    const head = `${a.day} ${a.month}${yearOf(a)}`;
    if (!b || (a.hour === b.hour && a.minute === b.minute && a.period === b.period)) return `${head}، ${clock(a, true)}`;
    return a.period === b.period ? `${head}، ${clock(a, false)}–${clock(b, true)}` : `${head}، ${clock(a, true)}–${clock(b, true)}`;
  }
  if (a.year === b.year && a.month === b.month) return `${a.day}–${b.day} ${a.month}${yearOf(a)}`;
  if (a.year === b.year) return `${a.day} ${a.month} – ${b.day} ${b.month}${yearOf(a)}`;
  return `${a.day} ${a.month} ${digits(a.year)} – ${b.day} ${b.month} ${digits(b.year)}`;
}
