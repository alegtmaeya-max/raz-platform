import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangeRows, matrixCsv, numberAr, percentAr, resultsCsv, sortKey, statusFilter, type ActivityResults, type LearningMatrix, type ResultRow } from '../src/lib/product/results';
import { editFailure } from '../src/lib/product/edit-failure';

const row = (name: string, status: string, score: number | null, last: string | null, extra: Partial<ResultRow> = {}): ResultRow =>
  ({ enrollment_id: name, full_name: name, status, attempts: score === null ? 0 : 1, last_at: last, score, full: 15, passed: score === null ? null : score >= 10, ...extra });
const rows = [row('سارة', 'approved', 14, '2026-12-02T10:00:00Z'), row('أحمد', 'awaiting', null, '2026-12-03T10:00:00Z'), row('بدر', 'not_submitted', null, null), row('ليلى', 'approved', 9, '2026-12-01T10:00:00Z')];

test('numbers use one Arabic format and a missing value is a dash, not zero', () => {
  assert.equal(numberAr(15), '١٥');
  assert.equal(numberAr(null), '—');
  assert.equal(percentAr(null), '—');
  assert.match(percentAr(66.6), /^٦٦[٫.]٦٪$/);
});
test('the table sorts by name, status, score and last submission, and filters by status', () => {
  assert.deepEqual(arrangeRows(rows, 'name').map(r => r.full_name), ['أحمد', 'بدر', 'سارة', 'ليلى']);
  assert.deepEqual(arrangeRows(rows, 'score').map(r => r.full_name), ['سارة', 'ليلى', 'أحمد', 'بدر']);
  assert.deepEqual(arrangeRows(rows, 'last').map(r => r.full_name)[0], 'أحمد');
  assert.deepEqual(arrangeRows(rows, 'status').map(r => r.status), ['not_submitted', 'awaiting', 'approved', 'approved']);
  assert.deepEqual(arrangeRows(rows, 'name', 'approved').map(r => r.full_name), ['سارة', 'ليلى']);
  assert.equal(rows.length, 4, 'sorting never mutates the source rows');
  assert.equal(sortKey('nonsense'), 'name');
  assert.equal(statusFilter('assignment', 'passed'), '', 'a status of another kind is ignored');
  assert.equal(statusFilter('assessment', 'passed'), 'passed');
});
test('the CSV carries the table, neutralises formula prefixes and never lists names for a rating form', () => {
  const evil = [...rows, row('=HYPERLINK("x")', 'approved', 12, null)];
  const results = { kind: 'assignment', id: 'a', title: 'واجب', version: 1, enrolled: 5, learner_work: true, full_score: 15, pass_score: 10, summary: { enrolled: 5 }, rows: evil } as ActivityResults;
  const csv = resultsCsv(results);
  assert.ok(csv.startsWith('﻿'), 'UTF-8 mark so Excel reads Arabic');
  assert.match(csv, /اسم المتدرب/);
  assert.equal(csv.includes('"=HYPERLINK'), false, 'a formula is never written as a formula');
  assert.match(csv, /ناجح/);
  const feedback = { kind: 'feedback', id: 'f', title: 'تقييم', version: 1, enrolled: 5, learner_work: true, summary: { enrolled: 5, responses: 3, distribution: [0, 0, 1, 1, 1] }, rows: [] } as ActivityResults;
  const anonymous = resultsCsv(feedback);
  assert.match(anonymous, /التقييم/);
  assert.equal(/سارة|أحمد/.test(anonymous), false);
  assert.equal(anonymous.trim().split(/\r?\n/).length, 6, 'header plus the five ratings');
});
test('the learning report CSV has one status and one score column per item', () => {
  const matrix: LearningMatrix = { offering_id: 'o', generated_at: '2026-12-09T00:00:00Z',
    items: [{ id: 'a', kind: 'assignment', title: 'الواجب الأول', full: 15 }, { id: 'q', kind: 'assessment', title: 'الاختبار', full: 10 }],
    rows: [{ enrollment_id: 'e', full_name: 'سارة', attendance_percent: 90, cells: { a: { status: 'approved', attempts: 1, score: 14 }, q: { status: 'not_started', attempts: 0 } } }] };
  const lines = matrixCsv(matrix).trim().split(/\r?\n/);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].split(',').length, 6);
  assert.match(lines[1], /معتمد/);
  assert.match(lines[1], /لم يبدأ/);
});
test('a refused edit is explained in Arabic words the trainer can act on', () => {
  assert.match(editFailure({ code: '40001' }).error ?? '', /تغيّر هذا العنصر/);
  assert.match(editFailure({ code: '42501' }).error ?? '', /الصلاحية/);
  assert.match(editFailure({ code: '23514', message: 'Field locked after learner work: max_score' }).error ?? '', /مقفل/);
  assert.match(editFailure({ code: '23514', message: 'Dates may only be extended after learner work' }).error ?? '', /تمديد/);
  assert.match(editFailure({ code: '23514', message: 'Learner work exists' }).error ?? '', /أغلقه/);
  assert.match(editFailure({ code: '22023', message: 'Duplicate choices' }).error ?? '', /الأسئلة/);
  assert.match(editFailure({ code: '22023', message: 'No changes' }).error ?? '', /لم تغيّر/);
  assert.ok(editFailure(null).error);
});
