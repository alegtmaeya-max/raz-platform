import test from 'node:test';
import assert from 'node:assert/strict';
import { groupTrainerOfferings, nextSession, whenLabel } from '../src/lib/training/trainer-view';

const now = new Date('2027-01-10T09:00:00Z'); // 12:00 in Makkah
const row = (id: string, starts: string, ends: string, status: 'draft' | 'published' | 'closed' | 'archived' = 'published') => ({ id, course_title: id, starts_at: starts, ends_at: ends, status });

test('batches are grouped by time and ordered for action', () => {
  const g = groupTrainerOfferings([
    row('old', '2026-11-01T08:00:00Z', '2026-11-03T08:00:00Z'),
    row('later', '2027-03-01T08:00:00Z', '2027-03-02T08:00:00Z'),
    row('soon', '2027-01-20T08:00:00Z', '2027-01-21T08:00:00Z'),
    row('run-b', '2027-01-09T08:00:00Z', '2027-01-15T08:00:00Z'),
    row('run-a', '2027-01-08T08:00:00Z', '2027-01-11T08:00:00Z'),
    row('arch', '2027-01-09T08:00:00Z', '2027-02-15T08:00:00Z', 'archived'),
  ], now);
  assert.deepEqual(g.live.map(r => r.id), ['run-a', 'run-b']);
  assert.deepEqual(g.upcoming.map(r => r.id), ['soon', 'later']);
  assert.deepEqual(g.past.map(r => r.id), ['arch', 'old']);
});

test('the next session is the one in progress, else the nearest that has not started; inactive ones are skipped', () => {
  const s = (id: string, a: string, b: string, active = true) => ({ id, title: id, starts_at: a, ends_at: b, active });
  assert.equal(nextSession([], now), null);
  assert.equal(nextSession([s('done', '2027-01-09T08:00:00Z', '2027-01-09T10:00:00Z')], now), null);
  const live = nextSession([s('later', '2027-01-12T08:00:00Z', '2027-01-12T10:00:00Z'), s('now', '2027-01-10T08:00:00Z', '2027-01-10T10:00:00Z')], now);
  assert.equal(live?.session.id, 'now');
  assert.equal(live?.inProgress, true);
  const upcoming = nextSession([s('off', '2027-01-11T08:00:00Z', '2027-01-11T10:00:00Z', false), s('b', '2027-01-13T08:00:00Z', '2027-01-13T10:00:00Z'), s('a', '2027-01-12T08:00:00Z', '2027-01-12T10:00:00Z')], now);
  assert.equal(upcoming?.session.id, 'a');
  assert.equal(upcoming?.inProgress, false);
});

test('when-labels count Makkah calendar days', () => {
  assert.equal(whenLabel('2027-01-10T08:00:00Z', now, true), 'الآن');
  assert.equal(whenLabel('2027-01-10T15:00:00Z', now), 'اليوم');
  assert.equal(whenLabel('2027-01-10T21:30:00Z', now), 'غدًا'); // 00:30 on the 11th in Makkah
  assert.equal(whenLabel('2027-01-12T08:00:00Z', now), 'بعد يومين');
  assert.equal(whenLabel('2027-01-15T08:00:00Z', now), 'بعد 5 أيام');
  assert.equal(whenLabel('2027-01-30T08:00:00Z', now), 'بعد 20 يومًا');
});
