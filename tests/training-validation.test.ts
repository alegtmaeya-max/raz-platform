import test from 'node:test';
import assert from 'node:assert/strict';
import { decimalHundredths, fromMakkahInput, toMakkahInput, parseTrainingChange } from '../src/lib/training/validation';

test('training money parsing preserves exact halalas and rejects rounding, exponents and negative prices', () => {
  assert.equal(decimalHundredths('١٩٩٫٩٩'), 19999);
  assert.equal(decimalHundredths('0.29'), 29);
  assert.equal(decimalHundredths('10.1'), 1010);
  for (const value of ['1.001', '-1', '1e3', 'Infinity', '', '1,000', '9007199254740991']) assert.equal(decimalHundredths(value), null);
  assert.equal(decimalHundredths('100.01', 10000), null);
});
test('training dates convert Riyadh civil time independently of host timezone and reject rollover', () => {
  assert.equal(fromMakkahInput('2026-10-01T00:30'), '2026-09-30T21:30:00.000Z');
  assert.equal(toMakkahInput('2026-09-30T21:30:00Z'), '2026-10-01T00:30');
  for (const value of ['2026-02-30T09:00', '2026-01-01T24:00', '2026-02-01T09:60', '2026-01-01', '2026-01-01T09:00Z']) assert.equal(fromMakkahInput(value), null);
});
test('training submission keeps create/update versions consistent and rejects malformed ownership references', () => {
  const form = new FormData();
  Object.entries({ entity: 'category', name: 'التطوير المهني', slug: 'career', description: '', active: 'true', expected_version: '0', reason: 'تصنيف برامج التدريب' }).forEach(([k,v]) => form.set(k,v));
  const created = parseTrainingChange(form, 'save');
  assert.ok(created.params); assert.equal(created.error, undefined);
  form.set('id', '00000000-0000-4000-8000-000000000001');
  assert.ok(parseTrainingChange(form, 'save').error);
  form.set('expected_version', '1'); assert.ok(parseTrainingChange(form, 'save').params);
  form.set('id', 'tampered'); assert.ok(parseTrainingChange(form, 'save').error);
  form.delete('id'); form.set('expected_version', '0'); form.set('active', 'yes'); assert.ok(parseTrainingChange(form, 'save').error);
});
