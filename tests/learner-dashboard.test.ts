import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs, foldLine, icsText } from '../src/lib/learner/calendar';
import { certificateChecklist, continueHref, remaining, untilLabel, type CardData } from '../src/lib/learner/dashboard';

const at = (iso: string) => Date.parse(iso);

test('deadline badges count Makkah calendar days: «ينتهي اليوم» is a date, not 24 hours', () => {
  const now = at('2026-12-20T10:00:00Z'); // 13:00 in Makkah
  assert.deepEqual(remaining('2026-12-20T20:30:00Z', now), { label: 'ينتهي اليوم', tone: 'danger' }); // 23:30 Makkah, same day
  assert.equal(remaining('2026-12-20T21:30:00Z', now).label, 'ينتهي غدًا'); // 00:30 the next day in Makkah, only 11 hours away
  assert.equal(remaining('2026-12-22T09:00:00Z', now).label, 'متبقٍ يومان');
  assert.match(remaining('2026-12-25T09:00:00Z', now).label, /^متبقٍ .+ أيام$/);
  assert.match(remaining('2027-01-20T09:00:00Z', now).label, /يومًا$/);
  assert.equal(remaining('2026-12-22T09:00:00Z', now).tone, 'warning');
  assert.equal(remaining('2027-01-20T09:00:00Z', now).tone, 'neutral');
});

test('the countdown speaks in days, hours and minutes and ends at zero', () => {
  const now = at('2026-12-20T10:00:00Z');
  assert.equal(untilLabel(now - 1000, now), null);
  assert.equal(untilLabel(now + 30_000, now), 'بعد دقيقة');
  assert.match(untilLabel(now + 5 * 60_000, now)!, /دقائق$/);
  assert.match(untilLabel(now + 135 * 60_000, now)!, /^بعد ساعتين و/);
  assert.match(untilLabel(now + 26 * 3_600_000, now)!, /^بعد يوم و/);
});

test('the calendar file carries the course page and never a meeting link; lines fold at 75 octets and text is escaped', () => {
  const ics = buildIcs({ courseTitle: 'دورة؛ الأمن, والسلامة', courseUrl: 'https://raz.example/my-courses/abc',
    sessions: [{ id: '11111111-1111-1111-1111-111111111111', title: 'الجلسة الأولى', starts_at: '2026-12-21T06:00:00Z', ends_at: '2026-12-21T08:00:00Z', version: 3 }], now: new Date('2026-12-20T00:00:00Z') });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/); assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.match(ics, /DTSTART:20261221T060000Z\r\n/); assert.match(ics, /DTEND:20261221T080000Z\r\n/); assert.match(ics, /SEQUENCE:2\r\n/);
  assert.match(ics, /URL:https:\/\/raz\.example\/my-courses\/abc\r\n/);
  assert.equal(/zoom|teams|meet\.google/i.test(ics), false);
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `line too long: ${line}`);
  assert.equal(icsText('a;b,c\\d\ne'), 'a\\;b\\,c\\\\d\\ne');
  // Unfolding gives back the original line, and a fold never splits a character.
  const long = 'SUMMARY:' + 'سلامة'.repeat(30);
  assert.equal(foldLine(long).split('\r\n ').join(''), long);
});

const card = (patch: Partial<CardData> = {}, cert: Partial<CardData['certificate']> = {}): CardData => ({
  enrollment_id: 'e', offering_id: 'o', course_title: 'دورة', starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-30T00:00:00Z', ended: false,
  attendance_percent: 80, attendance_required_percent: 75, assignments: { done: 2, total: 3 }, assessments: { done: 1, total: 2 }, continue: null, next_session: null,
  certificate: { certificate_id: null, eligible: false, offering_ended: false, reasons: ['offering_not_ended'], attendance: { status: 'pending', stale: false },
    assessments: { required: true, passed: 1, total: 2, met: false }, assignments: { required: false, passed: 0, total: 3, met: true }, ...cert }, ...patch });

test('«تابع» leads to the first undone activity, else the next session, else nowhere', () => {
  assert.equal(continueHref(card({ continue: { kind: 'assignment', id: 'a1', title: 'واجب', due_at: '2026-12-25T00:00:00Z' } }))!.href, '/my-courses/o/assignments/a1');
  assert.equal(continueHref(card({ continue: { kind: 'assessment', id: 'q1', title: 'اختبار', due_at: '2026-12-25T00:00:00Z' } }))!.href, '/my-courses/o?tab=activities');
  assert.equal(continueHref(card({ next_session: { id: 's', title: 'جلسة', starts_at: '2026-12-21T00:00:00Z', ends_at: '2026-12-21T01:00:00Z' } }))!.href, '/my-courses/o');
  assert.equal(continueHref(card()), null);
});

test('the checklist reflects the verdicts it is given: pending attendance, required checks only', () => {
  const running = certificateChecklist(card());
  assert.deepEqual(running.map(i => [i.key, i.ok]), [['attendance', null], ['assessments', false]]);
  assert.match(running[0].text, /80%/); assert.match(running[0].text, /75%/);
  const ended = certificateChecklist(card({ ended: true }, { offering_ended: true, attendance: { status: 'met', stale: false }, assessments: { required: true, passed: 2, total: 2, met: true } }));
  assert.deepEqual(ended.map(i => i.ok), [true, true]);
  const stale = certificateChecklist(card({}, { attendance: { status: 'unmet', stale: true } }));
  assert.equal(stale[0].ok, false);
});
