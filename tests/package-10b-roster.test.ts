import test from 'node:test';
import assert from 'node:assert/strict';
import { DELIVERY_LABELS, filterRoster, rosterCsv, type Roster, type RosterRow } from '../src/lib/product/delivery';

const row = (over: Partial<RosterRow>): RosterRow => ({ enrollment_id: 'e', full_name: 'متدرب', email: null, phone: null, status: 'active', attendance_percent: null, assignments_done: 0, assessments_done: 0, ...over });
const rows = [
  row({ enrollment_id: '1', full_name: 'أحمد المطيري', email: 'Ahmed@example.com', phone: '+966501234567' }),
  row({ enrollment_id: '2', full_name: 'إبراهيم الحربي', email: 'ib@example.com', phone: '+966555000111' }),
  row({ enrollment_id: '3', full_name: 'سارة العتيبي', email: null, phone: null }),
];

test('roster search matches name, e-mail and phone regardless of case, hamza form and digit script', () => {
  assert.equal(filterRoster(rows, '').length, 3);
  assert.deepEqual(filterRoster(rows, 'احمد').map(r => r.enrollment_id), ['1'], 'أ and ا are the same letter');
  assert.deepEqual(filterRoster(rows, 'ابراهيم').map(r => r.enrollment_id), ['2']);
  assert.deepEqual(filterRoster(rows, 'AHMED@').map(r => r.enrollment_id), ['1']);
  assert.deepEqual(filterRoster(rows, '٥٥٥٠٠٠').map(r => r.enrollment_id), ['2'], 'Arabic-Indic digits find the Latin-digit phone');
  assert.deepEqual(filterRoster(rows, 'لا أحد'), []);
});

test('roster CSV carries every row (not the search result), a BOM, quoted cells and neutralised formula prefixes', () => {
  const roster: Roster = { offering_id: 'o', generated_at: '2026-12-09T00:00:00Z', assignments_total: 2, assessments_total: 1,
    rows: [...rows, row({ enrollment_id: '4', full_name: '=HYPERLINK("http://evil")', email: '+x@example.com', attendance_percent: 81.8, assignments_done: 2, assessments_done: 1, status: 'completed' })] };
  const csv = rosterCsv(roster);
  assert.ok(csv.startsWith('﻿'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 1 + 4);
  assert.match(lines[0], /واجبات منجزة \(من 2\)/);
  assert.match(lines[0], /اختبارات منجزة \(من 1\)/);
  assert.match(lines[4], /^"'=HYPERLINK/, 'a formula in a name cannot run in Excel');
  assert.match(lines[4], /"'\+x@example.com"/);
  assert.match(lines[4], /"أتمّ الدورة","81.8","2","1"$/);
});

test('delivery statuses have the Arabic labels the owner specified', () => {
  assert.deepEqual(Object.values(DELIVERY_LABELS), ['لم تبدأ', 'جارية', 'انتهت في الموعد', 'انتهت مبكرًا', 'لم تُقدَّم']);
});
