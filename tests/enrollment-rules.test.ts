import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRemaining, occupancyPercent, registrationLine, registrationState } from '../src/lib/enrollments/rules';
import { dashboardCsv, dashboardHref, parseDashboardSearch, reportCsv, type DashboardRow, type OfferingReport } from '../src/lib/enrollments/input';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const now = new Date('2026-12-13T10:00:00Z');
const at = (ms: number) => new Date(now.getTime() + ms).toISOString();

test('occupancy never divides by zero and rounds to one decimal', () => {
  assert.equal(occupancyPercent(0, 0), null);
  assert.equal(occupancyPercent(3, 0), null);
  assert.equal(occupancyPercent(0, 10), 0);
  assert.equal(occupancyPercent(1, 3), 33.3);
  assert.equal(occupancyPercent(10, 10), 100);
  assert.equal(occupancyPercent(12, 10), 120);
});

test('the four registration states, with the closing instant already closed', () => {
  const base = { status: 'published', opens: at(-DAY), closes: at(DAY), capacity: 2, occupied: 1, now };
  assert.equal(registrationState(base), 'open');
  assert.equal(registrationState({ ...base, opens: at(MIN) }), 'not_open');
  assert.equal(registrationState({ ...base, opens: at(0) }), 'open');
  assert.equal(registrationState({ ...base, occupied: 2 }), 'full');
  assert.equal(registrationState({ ...base, closes: at(1) }), 'open');
  assert.equal(registrationState({ ...base, closes: at(0) }), 'closed');
  assert.equal(registrationState({ ...base, occupied: 2, closes: at(-1) }), 'closed', 'a full offering whose window ended is closed, not full');
  assert.equal(registrationState({ ...base, status: 'closed' }), 'closed');
  assert.equal(registrationState({ ...base, status: 'draft' }), 'unpublished');
});

test('the countdown text keeps the two largest units and rounds down', () => {
  assert.equal(formatRemaining(0), 'أقل من دقيقة');
  assert.equal(formatRemaining(59_999), 'أقل من دقيقة');
  assert.equal(formatRemaining(MIN), 'دقيقة');
  assert.equal(formatRemaining(2 * MIN), 'دقيقتين');
  assert.equal(formatRemaining(HOUR + 30 * MIN), 'ساعة و٣٠ دقيقة'.replace('٣٠', (30).toLocaleString('ar-SA')));
  assert.equal(formatRemaining(2 * DAY + 5 * HOUR + 59 * MIN), `يومين و${(5).toLocaleString('ar-SA')} ساعات`);
  assert.equal(formatRemaining(DAY), 'يوم');
  assert.equal(formatRemaining(-5), 'أقل من دقيقة', 'a negative remainder never shows a negative time');
  assert.match(registrationLine({ status: 'published', opens: at(-DAY), closes: at(2 * DAY + 5 * HOUR), capacity: 5, occupied: 0, now }), /^يُغلق بعد يومين و/);
  assert.match(registrationLine({ status: 'published', opens: at(3 * HOUR), closes: at(DAY), capacity: 5, occupied: 0, now }), /^يُفتح بعد /);
  assert.equal(registrationLine({ status: 'published', opens: at(-DAY), closes: at(DAY), capacity: 5, occupied: 5, now }), 'مكتمل المقاعد');
});

test('the search parameters are validated, never trusted', () => {
  const ok = parseDashboardSearch({ q: '  حج  ', status: 'open', course: '11111111-1111-4111-8111-111111111111', from: '2026-12-01', to: '2026-12-31', quick: 'closing72', n: '60' });
  assert.deepEqual(ok, { q: 'حج', status: 'open', course: '11111111-1111-4111-8111-111111111111', trainer: '', from: '2026-12-01', to: '2026-12-31', quick: 'closing72', n: 75 });
  const bad = parseDashboardSearch({ status: 'x', course: 'nope', trainer: "1' or 1=1", from: '2026-13-40', to: '2026-02-30', quick: 'zzz', n: '-5', q: 'x'.repeat(500) });
  assert.equal(bad.status, '');
  assert.equal(bad.course, '');
  assert.equal(bad.trainer, '');
  assert.equal(bad.from, '');
  assert.equal(bad.to, '');
  assert.equal(bad.quick, '');
  assert.equal(bad.n, 25);
  assert.equal(bad.q.length, 160);
  assert.equal(parseDashboardSearch({ from: '2026-12-10', to: '2026-12-01' }).to, '', 'an end before the start is dropped');
  assert.equal(parseDashboardSearch({ n: '99999' }).n, 200);
  assert.equal(parseDashboardSearch({ status: ['open', 'ended'] }).status, 'open', 'repeated parameters take the first');
  assert.equal(dashboardHref({ status: 'open', n: 25 }), '/admin/enrollments?status=open');
  assert.equal(dashboardHref({ q: 'a b', n: 50 }), '/admin/enrollments?q=a+b&n=50');
});

const row = (over: Partial<DashboardRow> = {}): DashboardRow => ({
  id: 'o1', course_id: 'c1', course_title: '=HYPERLINK("x")', starts_at: '2026-12-20T09:00:00Z', ends_at: '2026-12-20T13:00:00Z', status: 'published', phase: 'upcoming',
  registration_opens_at: '2026-12-01T00:00:00Z', registration_closes_at: '2026-12-19T00:00:00Z', capacity: 10, occupied: 4, remaining: 6, occupancy_percent: 40, registration_state: 'open',
  pending: 0, active: 4, completed: 0, cancelled: 1, attendance_percent: null, sessions_total: 2, sessions_delivered: 0, certificates: 0, rating_average: null, rating_responses: 0, trainers: 'مدرب', trainer_count: 1, ...over,
});

test('the dashboard CSV has a byte-order mark, neutralises formulas, uses Makkah time and says when it was cut', () => {
  const csv = dashboardCsv([row()]);
  assert.ok(csv.startsWith('﻿'));
  assert.ok(!csv.includes('"=HYPERLINK'), 'a formula is never written as a formula');
  assert.match(csv, /2026-12-20 12:00:00/, '09:00Z is noon in Makkah');
  assert.ok(!csv.includes('تنبيه'));
  const cut = dashboardCsv([row()], 2400);
  assert.match(cut, /تنبيه: الملف مقتطع عند 1 صفًا من أصل 2400/);
});

test('the report CSV carries the reasons, the certificate and a truncation notice', () => {
  const report = {
    summary: { assignments_total: 2, assessments_total: 1 }, roster_truncated: true,
    roster: [{ full_name: 'متدرب', email: 'a@example.com', phone: null, created_at: '2026-12-02T10:00:00Z', status: 'active', attendance_percent: 50, assignments_done: 1, assessments_done: 0,
      eligible: false, reasons: ['attendance'], certificate: null }],
  } as unknown as OfferingReport;
  const csv = reportCsv(report);
  assert.ok(csv.startsWith('﻿'));
  assert.match(csv, /1\/2/);
  assert.match(csv, /0\/1/);
  assert.match(csv, /لا/);
  assert.match(csv, /تنبيه: الكشف مقتطع/);
});
