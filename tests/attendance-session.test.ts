import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateSessionAttendance } from '../src/lib/attendance/session';

const session = { start: 1000, end: 1600 };

test('an empty attendance list records absence, not a missing session', () => {
  assert.deepEqual(calculateSessionAttendance(session, [], 8000), {
    scheduledSeconds: 600, attendedSeconds: 0, absentSeconds: 600,
    thresholdBps: 8000, meetsThreshold: false, intervals: [],
  });
});

test('clips early joins and late leaves to the scheduled session', () => {
  const result = calculateSessionAttendance(session, [{ start: 900, end: 1700 }], 10000);
  assert.equal(result.attendedSeconds, 600);
  assert.equal(result.meetsThreshold, true);
  assert.deepEqual(result.intervals, [session]);
});

test('merges duplicates, nested intervals, overlapping devices and touching intervals once', () => {
  const result = calculateSessionAttendance(session, [
    { start: 1200, end: 1500 }, { start: 1000, end: 1300 },
    { start: 1000, end: 1300 }, { start: 1100, end: 1150 },
    { start: 1500, end: 1600 },
  ], 10000);
  assert.equal(result.attendedSeconds, 600);
  assert.deepEqual(result.intervals, [session]);
});

test('disconnect gaps remain absence and wholly external intervals count zero', () => {
  const result = calculateSessionAttendance(session, [
    { start: 900, end: 1000 }, { start: 1000, end: 1100 },
    { start: 1300, end: 1400 }, { start: 1600, end: 1700 },
  ], 8000);
  assert.equal(result.attendedSeconds, 200);
  assert.equal(result.absentSeconds, 400);
});

test('uses the exact 287/360 and 288/360 boundary without rounding', () => {
  const window = { start: 1000, end: 1000 + 360 * 60 };
  for (const [seconds, expected] of [[287 * 60, false], [288 * 60 - 1, false], [288 * 60, true]] as const) {
    assert.equal(calculateSessionAttendance(window, [{ start: 1000, end: 1000 + seconds }], 8000).meetsThreshold, expected);
  }
});

test('requires an explicit saved threshold and supports zero and full attendance policies', () => {
  assert.equal(calculateSessionAttendance(session, [], 0).meetsThreshold, true);
  assert.equal(calculateSessionAttendance(session, [{ start: 1000, end: 1599 }], 10000).meetsThreshold, false);
  for (const threshold of [-1, 10001, 80.5, NaN, Infinity, undefined]) {
    assert.throws(() => calculateSessionAttendance(session, [], threshold as number), RangeError);
  }
});

test('rejects malformed session boundaries instead of producing an eligibility result', () => {
  for (const window of [
    { start: 100, end: 100 }, { start: 200, end: 100 }, { start: -1, end: 100 },
    { start: 0.5, end: 100 }, { start: NaN, end: 100 }, { start: 0, end: Infinity },
    { start: 0, end: Number.MAX_SAFE_INTEGER + 1 },
  ]) assert.throws(() => calculateSessionAttendance(window, [], 8000), RangeError);
});

test('one malformed attendance interval rejects the whole calculation even outside the session', () => {
  for (const interval of [
    { start: 1000, end: 1000 }, { start: 1100, end: 1000 }, { start: -10, end: -5 },
    { start: 1000.5, end: 1200 }, { start: 1000, end: NaN },
  ]) assert.throws(() => calculateSessionAttendance(session, [session, interval], 8000), RangeError);
});

test('does not mutate or retain references to supplied records', () => {
  const window = Object.freeze({ ...session });
  const records = Object.freeze([Object.freeze({ start: 1200, end: 1500 }), Object.freeze({ start: 1000, end: 1250 })]);
  const result = calculateSessionAttendance(window, records, 8000);
  assert.deepEqual(records.map(row => row.start), [1200, 1000]);
  assert.deepEqual(result.intervals, [{ start: 1000, end: 1500 }]);
  assert.notEqual(result.intervals[0], records[0]);
});

test('keeps safe integer precision near the maximum timestamp', () => {
  const end = Number.MAX_SAFE_INTEGER;
  const result = calculateSessionAttendance({ start: end - 600, end }, [{ start: end - 480, end }], 8000);
  assert.equal(result.attendedSeconds, 480);
  assert.equal(result.meetsThreshold, true);
});

test('uses exact arithmetic when duration times threshold exceeds safe floating point range', () => {
  const duration = Number.MAX_SAFE_INTEGER;
  const required = Number((BigInt(duration) * 8000n + 9999n) / 10000n);
  const window = { start: 0, end: duration };
  assert.equal(calculateSessionAttendance(window, [{ start: 0, end: required - 1 }], 8000).meetsThreshold, false);
  assert.equal(calculateSessionAttendance(window, [{ start: 0, end: required }], 8000).meetsThreshold, true);
});

test('matches an independent per-second coverage oracle for deterministic mixed imports', () => {
  let seed = 42;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  for (let round = 0; round < 200; round++) {
    const records = Array.from({ length: next() % 20 }, () => {
      const start = next() % 100;
      return { start, end: start + 1 + next() % 60 };
    });
    const window = { start: 30, end: 90 };
    let expected = 0;
    for (let second = 30; second < 90; second++) {
      if (records.some(interval => interval.start <= second && interval.end > second)) expected++;
    }
    const result = calculateSessionAttendance(window, records, 8000);
    assert.equal(result.attendedSeconds, expected);
    assert.equal(result.absentSeconds, 60 - expected);
    assert.equal(result.meetsThreshold, expected * 5 >= 60 * 4);
    assert.deepEqual(calculateSessionAttendance(window, [...records].reverse(), 8000), result);
    assert.deepEqual(calculateSessionAttendance(window, [...records, ...records], 8000), result);
    assert.deepEqual(calculateSessionAttendance(window, result.intervals, 8000), result);
  }
});
