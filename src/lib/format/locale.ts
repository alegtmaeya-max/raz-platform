// The platform's one number and date convention (package 11هـ, owner's decision): Western digits 0–9 everywhere, Arabic words.
//   number   «1,250»          percent «80%», «14.3%» (Latin percent sign and decimal point, never the Arabic percent sign U+066A or decimal separator U+066B)
//   date     «2026/12/11»     time    «6:00 م»          date and time «2026/12/11، 6:00 م»
// Every Intl formatter in src uses one of the two locales below. The certificate sheet and its PDF are the only exception:
// issued certificates must look exactly as they did, so they keep `formatCertificateDate` (see catalog-data.ts).
export const NUMBER_LOCALE = 'ar-SA-u-nu-latn';
export const DATE_LOCALE = 'ar-SA-u-ca-gregory-nu-latn';
export const ZONE = 'Asia/Riyadh';
/** `lang` for native date and time inputs: Chromium draws their digits from the field's language. en-ZA shows «2026/12/11» in 0–9. */
export const DATE_INPUT_LANG = 'en-ZA';

/** Digits that must never reach the interface: Arabic-Indic (U+0660–U+0669) and Extended Arabic-Indic (U+06F0–U+06F9). */
export const EASTERN_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/;

const numberFormats = new Map<string, Intl.NumberFormat>();
function numberFormat(options: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const key = JSON.stringify(options);
  let format = numberFormats.get(key);
  if (!format) { format = new Intl.NumberFormat(NUMBER_LOCALE, options); numberFormats.set(key, format); }
  return format;
}

/** «1,250», «4.5». Not a number → «—». */
export function formatNumber(value: number | null | undefined, maximumFractionDigits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return numberFormat({ maximumFractionDigits }).format(Number(value));
}
/** A whole number without grouping, for years and ordinals: «2026», «3». */
export const formatPlain = (value: number) => numberFormat({ useGrouping: false, maximumFractionDigits: 0 }).format(value);
/** «80%», «14.3%». The value is already a percentage (0–100), not a fraction. */
export function formatPercent(value: number | null | undefined, maximumFractionDigits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `${numberFormat({ maximumFractionDigits }).format(Number(value))}%`;
}
/** «150.00 ر.س.» */
export function formatMoney(halalas: number): string {
  return numberFormat({ style: 'currency', currency: 'SAR' }).format(halalas / 100);
}

const dateParts = new Intl.DateTimeFormat(DATE_LOCALE, { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeParts = new Intl.DateTimeFormat(DATE_LOCALE, { timeZone: ZONE, hour: 'numeric', minute: '2-digit', hour12: true });
const pick = (parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? '';
const toDate = (value: string | number | Date) => (value instanceof Date ? value : new Date(value));

/** «2026/12/11» in Makkah time. Empty for a value that is not a date. */
export function formatDate(value: string | number | Date): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = dateParts.formatToParts(date);
  return `${pick(parts, 'year')}/${pick(parts, 'month')}/${pick(parts, 'day')}`;
}
/** «6:00 م» in Makkah time. */
export function formatTime(value: string | number | Date): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = timeParts.formatToParts(date);
  return `${pick(parts, 'hour')}:${pick(parts, 'minute')} ${pick(parts, 'dayPeriod')}`.trim();
}
/** «2026/12/11، 6:00 م» in Makkah time. */
export function formatDateTime(value: string | number | Date): string {
  const day = formatDate(value);
  return day ? `${day}، ${formatTime(value)}` : '';
}
/** «2026/12/11» for a calendar day «YYYY-MM-DD» (no time zone shift). */
export function formatDay(day: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.replaceAll('-', '/') : '';
}

/**
 * Stored text the database generated before package 11هـ (the default completion terms in terms snapshots, written with Arabic-Indic digits and the Arabic percent sign) is shown
 * with 0–9, «%» and «.». The stored record is not changed; only its display follows the platform convention.
 */
export function westernDigits(text: string): string {
  return text.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/\u066A/g, '%').replace(/\u066B/g, '.');
}
