import test from 'node:test';
import assert from 'node:assert/strict';
import { barGeometry, dayBucket, deltaOf, percentText, weekEndLabel } from '../src/lib/home/metrics';

test('deltaOf: arrows carry the amount and the comparison period, and missing data is said out loud', () => {
  assert.deepEqual(deltaOf(5, 2, 'الأسبوع السابق'), { direction: 'up', text: '↑ 3 عن الأسبوع السابق' });
  assert.deepEqual(deltaOf(2, 5, 'الأسبوع السابق'), { direction: 'down', text: '↓ 3 عن الأسبوع السابق' });
  assert.equal(deltaOf(4, 4, 'الأسبوع السابق').direction, 'same');
  assert.equal(deltaOf(3, 0, 'الأسبوع السابق').direction, 'up', 'a previous zero is not a division');
  assert.equal(deltaOf(40, null, '30 يومًا السابقة', 'نقطة').direction, 'none');
  assert.equal(deltaOf(null, 40, '30 يومًا السابقة').direction, 'none');
  assert.equal(deltaOf(66.7, 62.2, '30 يومًا السابقة', 'نقطة').text, '↑ 4.5 نقطة عن 30 يومًا السابقة');
});

test('percentText shows a dash instead of 0% when there is nothing to divide', () => {
  assert.equal(percentText(null), '—'); assert.equal(percentText(0), '0%'); assert.equal(percentText(66.7), '66.7%');
});

test('barGeometry: the oldest week is at the right edge, the latest at the left, nothing leaves the box, zero stays visible', () => {
  const counts = [1, 0, 4, 2, 0, 0, 0, 0, 0, 0, 3, 8];
  const bars = barGeometry(counts, 720, 180);
  assert.equal(bars.length, 12);
  assert.ok(bars[0].x > bars[11].x, 'index 0 (oldest) is to the right of the last one');
  for (const bar of bars) { assert.ok(bar.x >= 0 && bar.x + bar.width <= 720.01); assert.ok(bar.y >= 0 && bar.y + bar.height <= 180.01); assert.ok(bar.height >= 2); }
  assert.equal(bars[11].height, 180, 'the highest week fills the height');
  assert.ok(bars[1].height < bars[0].height, 'a zero week is a stub, not a bar');
  assert.deepEqual(barGeometry([0, 0, 0], 300, 100).map(bar => bar.height), [2, 2, 2], 'all zeros do not divide by zero');
});

test('dayBucket follows the Makkah calendar day, not UTC', () => {
  const now = new Date('2026-12-17T21:30:00Z'); // 00:30 on the 18th in Makkah
  assert.equal(dayBucket('2026-12-17T22:00:00Z', now), 'today');
  assert.equal(dayBucket('2026-12-18T10:00:00Z', now), 'today', '13:00 in Makkah is still the 18th');
  assert.equal(dayBucket('2026-12-19T10:00:00Z', now), 'tomorrow');
  assert.equal(dayBucket('2026-12-21T10:00:00Z', now), 'later');
});

test('weekEndLabel names the day the 7-day window ends', () => {
  assert.equal(weekEndLabel('2026-12-17T10:00:00Z'), 'الأسبوع المنتهي في 17 ديسمبر');
});
