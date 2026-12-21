import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatRange } from '../src/lib/format/range';

const now = new Date('2026-12-15T09:00:00Z'); // 15 Dec 2026, Makkah time

test('same day: one line with the time range and the Arabic comma, not «·»', () => {
  assert.equal(formatRange('2026-12-11T15:00:00Z', '2026-12-11T16:00:00Z', now), '11 ديسمبر، 6:00–7:00 م');
});
test('same day across noon keeps both day periods', () => {
  assert.equal(formatRange('2026-12-11T07:00:00Z', '2026-12-11T10:00:00Z', now), '11 ديسمبر، 10:00 ص–1:00 م');
});
test('several days in one month: «11–17 ديسمبر», year dropped in the current year', () => {
  assert.equal(formatRange('2026-12-11T03:00:00Z', '2026-12-17T10:00:00Z', now), '11–17 ديسمبر');
});
test('another year keeps the year; across months and years both ends are spelled out', () => {
  assert.equal(formatRange('2027-01-11T03:00:00Z', '2027-01-17T10:00:00Z', now), '11–17 يناير 2027');
  assert.equal(formatRange('2026-11-28T03:00:00Z', '2026-12-03T10:00:00Z', now), '28 نوفمبر – 3 ديسمبر');
  assert.equal(formatRange('2026-12-30T03:00:00Z', '2027-01-03T10:00:00Z', now), '30 ديسمبر 2026 – 3 يناير 2027');
});
test('Makkah time decides the day, not UTC', () => {
  // 21:30 UTC on the 11th is 00:30 on the 12th in Makkah.
  assert.equal(formatRange('2026-12-11T21:30:00Z', '2026-12-12T00:30:00Z', now), '12 ديسمبر، 12:30–3:30 ص');
});
test('missing end, bad input', () => {
  assert.equal(formatRange('2026-12-11T03:00:00Z', null, now), '11 ديسمبر، 6:00 ص');
  assert.equal(formatRange('not a date', null, now), '');
});

const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : /\.(tsx?|css)$/.test(e.name) ? [path.join(dir, e.name)] : []);
test('«·» never sits in the interface: it reads like the Arabic zero «0» next to a number', () => {
  const offenders = files('src').filter(f => fs.readFileSync(f, 'utf8').includes('·'));
  assert.deepEqual(offenders, []);
});
