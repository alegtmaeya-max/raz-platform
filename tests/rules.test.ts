import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meetsAttendance, normalizeSaudiMobile } from '../src/lib/rules';

test('attendance uses the exact boundary, not a rounded percentage', () => {
  assert.equal(meetsAttendance(287 * 60, 360 * 60), false);
  assert.equal(meetsAttendance(288 * 60, 360 * 60), true);
  assert.equal(meetsAttendance(288 * 60 - 1, 360 * 60), false);
  assert.equal(meetsAttendance(360 * 60, 360 * 60, 10000), true);
});
test('missing and malformed attendance cannot issue eligibility', () => {
  for (const args of [[0, 0], [-1, 100], [NaN, 100], [Infinity, 100], [1.5, 100], [100, 100, 10001]]) {
    assert.equal(meetsAttendance(args[0], args[1], args[2]), false);
  }
});
test('normalizes local and Arabic Saudi mobile input without accepting arbitrary identifiers', () => {
  assert.equal(normalizeSaudiMobile('٠٥٠١٢٣٤٥٦٧'), '+966501234567');
  assert.equal(normalizeSaudiMobile('+966 50 123 4567'), '+966501234567');
  assert.equal(normalizeSaudiMobile('966501234567'), '+966501234567');
  for (const input of ['1234567890', '051234', '+15551234567', 'user@example.com']) assert.equal(normalizeSaudiMobile(input), null);
});
