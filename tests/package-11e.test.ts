// Package 11هـ: Western digits 0–9 across the platform (owner's decision), the certificate excepted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EASTERN_DIGITS, westernDigits, formatDate, formatDateTime, formatDay, formatMoney, formatNumber, formatPercent, formatPlain, formatTime } from '../src/lib/format/locale';
import { count, NOUNS } from '../src/lib/format/plural';
import { formatRange } from '../src/lib/format/range';
import { formatCertificateDate, formatHalalas, formatMakkahDate } from '../src/lib/catalog-data';
import { numberAr, percentAr } from '../src/lib/product/results';
import { digits, percentText, weekEndLabel } from '../src/lib/home/metrics';
import { attendancePercent } from '../src/lib/product/certificates';
import { templateValueMap } from '../src/lib/product/certificate-template';

const ARABIC_SIGNS = /[\u066A\u066B]/; // «٪» and «٫»
const clean = (value: string, what: string) => {
  assert.doesNotMatch(value, EASTERN_DIGITS, `${what}: ${value}`);
  assert.doesNotMatch(value, ARABIC_SIGNS, `${what}: ${value}`);
};

test('the unified formatter: number, percent, date and time in the owner\'s examples', () => {
  assert.equal(formatNumber(1250), '1,250');
  assert.equal(formatNumber(4.5), '4.5');
  assert.equal(formatNumber(null), '—');
  assert.equal(formatPercent(80), '80%');
  assert.equal(formatPercent(14.28), '14.3%');
  assert.equal(formatPercent(undefined), '—');
  assert.equal(formatPlain(2026), '2026');
  assert.equal(formatDate('2026-12-11T15:00:00Z'), '2026/12/11');
  assert.equal(formatTime('2026-12-11T15:00:00Z'), '6:00 م');
  assert.equal(formatDateTime('2026-12-11T15:00:00Z'), '2026/12/11، 6:00 م');
  assert.equal(formatDate('2026-12-11T21:30:00Z'), '2026/12/12', 'Makkah time decides the day');
  assert.equal(formatDay('2026-09-21'), '2026/09/21');
  assert.equal(formatDate('not a date'), '');
  assert.equal(formatMakkahDate('2026-12-11T15:00:00Z'), '2026/12/11');
  assert.equal(formatMakkahDate('2026-12-11T15:00:00Z', true), '2026/12/11، 6:00 م');
  assert.equal(percentAr(66.6), '66.6%');
  assert.equal(numberAr(15), '15');
  assert.equal(attendancePercent(2880, 3600), '80%');
});

test('no formatting function emits U+0660–U+0669, U+06F0–U+06F9, «٪» or «٫»', () => {
  const values = [0, 1, 2, 3, 7, 9, 10, 11, 12, 99, 100, 101, 1234, 98765.4321, 0.5, 14.28];
  for (const v of values) {
    clean(formatNumber(v), 'formatNumber'); clean(formatPercent(v), 'formatPercent'); clean(formatMoney(v * 100), 'formatMoney');
    clean(numberAr(v), 'numberAr'); clean(percentAr(v), 'percentAr'); clean(digits(v), 'home digits'); clean(percentText(v), 'percentText');
    clean(formatHalalas(Math.round(v * 100)), 'formatHalalas');
    for (const kind of Object.keys(NOUNS) as Array<keyof typeof NOUNS>) clean(count(Math.round(v), kind), `count(${kind})`);
  }
  const instants = ['2026-01-05T03:07:00Z', '2026-12-11T15:00:00Z', '2027-09-29T20:59:00Z', '2026-06-30T21:00:00Z'];
  for (const at of instants) {
    clean(formatDate(at), 'formatDate'); clean(formatTime(at), 'formatTime'); clean(formatDateTime(at), 'formatDateTime');
    clean(formatMakkahDate(at), 'formatMakkahDate'); clean(formatMakkahDate(at, true), 'formatMakkahDate+time');
    clean(weekEndLabel(at), 'weekEndLabel');
    for (const to of instants) clean(formatRange(at, to, new Date('2026-12-15T09:00:00Z')), 'formatRange');
  }
});

test('stored default terms generated before 11هـ are shown with 0–9, «%» and «.», unchanged in the database', () => {
  assert.equal(westernDigits('حضور ٨٠٪ من مدة الجلسات على الأقل'), 'حضور 80% من مدة الجلسات على الأقل');
  assert.equal(westernDigits('حضور ٧٢٫٥٪'), 'حضور 72.5%');
  assert.equal(westernDigits('۱۲۳'), '123');
});

test('the certificate keeps its issued look: Arabic-Indic digits in the sheet and the PDF', () => {
  assert.match(formatCertificateDate('2026-12-11T15:00:00Z'), EASTERN_DIGITS);
  const values = templateValueMap({ learnerName: 'س', courseTitle: 'د', hours: 12, startsAt: '2026-12-01T06:00:00Z', endsAt: '2026-12-11T15:00:00Z', number: null });
  assert.match(values['{عدد_الساعات}'], EASTERN_DIGITS);
  assert.match(values['{تاريخ_البداية}'], EASTERN_DIGITS);
  for (const file of ['src/lib/product/certificate-pdf.ts', 'src/components/product/certificate-sheet.tsx', 'src/lib/product/certificate-template.ts']) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /formatMakkahDate|format\/locale/, `${file} must keep the certificate formatter`);
  }
});

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : /\.(tsx?|css)$/.test(e.name) ? [path.join(dir, e.name)] : []);
// The certificate files, and the input normalisers that turn typed Arabic digits into 0–9.
const CERTIFICATE = new Set(['src/lib/product/certificate-template.ts', 'src/lib/product/certificate-pdf.ts', 'src/components/product/certificate-sheet.tsx', 'src/lib/product/arabic-pdf.ts']);
const NORMALISER = /indexOf|\[٠-٩\]|\[۰-۹\]|ARABIC_INDIC|٠-٩|replace\('٫'/;

test('src holds no Arabic-Indic digit, «٪», «٫» or Arabic-digit locale outside the certificate', () => {
  const offenders: string[] = [];
  for (const file of files('src')) {
    if (CERTIFICATE.has(file)) continue;
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (NORMALISER.test(line)) return;
      if (EASTERN_DIGITS.test(line) || ARABIC_SIGNS.test(line)) offenders.push(`${file}:${i + 1} digit`);
      if (/style:\s*'percent'/.test(line)) offenders.push(`${file}:${i + 1} percent style prints «٪»`);
      if (/nu-arab/.test(line)) offenders.push(`${file}:${i + 1} nu-arab`);
      // A bare 'ar-SA' (or 'ar-SA-u-ca-gregory') locale prints Arabic-Indic digits.
      if (/(NumberFormat|DateTimeFormat|toLocaleString)\(\s*'ar(-SA)?(-u-ca-gregory)?'/.test(line) && !(file === 'src/lib/catalog-data.ts' && /DateTimeFormat\('ar-SA', \{ dateStyle: 'long'/.test(line))) offenders.push(`${file}:${i + 1} locale`);
    });
  }
  const catalog = fs.readFileSync('src/lib/catalog-data.ts', 'utf8');
  assert.equal((catalog.match(/DateTimeFormat\('ar-SA',/g) ?? []).length, 1, 'only formatCertificateDate keeps ar-SA');
  assert.deepEqual(offenders, []);
});

test('every native date and date-time field draws 0–9 (lang="en-ZA"), with its Arabic label outside it', () => {
  const missing: string[] = [];
  for (const file of files('src')) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/<input[^>]*type="(date|datetime-local|time)"[^>]*>/g)) if (!/lang="en-ZA"/.test(match[0])) missing.push(`${file}: ${match[0].slice(0, 60)}`);
  }
  assert.deepEqual(missing, []);
});
