/** UTC Unix seconds. Adapters must validate identity and timestamp precision before calling. */
export interface AttendanceInterval {
  readonly start: number;
  readonly end: number;
}

export interface SessionAttendance {
  readonly scheduledSeconds: number;
  readonly attendedSeconds: number;
  readonly absentSeconds: number;
  readonly thresholdBps: number;
  readonly meetsThreshold: boolean;
  readonly intervals: readonly AttendanceInterval[];
}

function validateInterval(interval: AttendanceInterval): void {
  if (!interval || !Number.isSafeInteger(interval.start) || !Number.isSafeInteger(interval.end)
    || interval.start < 0 || interval.end <= interval.start) {
    throw new RangeError('Attendance intervals require non-negative integer UTC seconds and end > start.');
  }
}

/**
 * Calculate one learner's attendance for ONE authorized session.
 * Input intervals are half-open [start, end). Duplicates, overlap and touching
 * intervals count once; time outside the session never counts. Invalid input
 * rejects the entire calculation, so an incomplete import cannot look valid.
 *
 * This pure function does not authenticate a learner, approve an import, persist
 * attendance, or issue a certificate. The caller supplies the saved threshold
 * for the enrollment (basis points, 8000 = 80%), not a browser-selected value.
 */
export function calculateSessionAttendance(
  session: AttendanceInterval,
  attendance: readonly AttendanceInterval[],
  thresholdBps: number,
): SessionAttendance {
  validateInterval(session);
  if (!Number.isSafeInteger(thresholdBps) || thresholdBps < 0 || thresholdBps > 10000) {
    throw new RangeError('Attendance threshold must be an integer from 0 to 10000 basis points.');
  }
  if (!Array.isArray(attendance)) throw new TypeError('Attendance must be an array of intervals.');

  const clipped: AttendanceInterval[] = [];
  for (const interval of attendance) {
    validateInterval(interval);
    const start = Math.max(session.start, interval.start);
    const end = Math.min(session.end, interval.end);
    if (start < end) clipped.push({ start, end });
  }
  clipped.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: AttendanceInterval[] = [];
  for (const interval of clipped) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) {
      merged[merged.length - 1] = { start: previous.start, end: Math.max(previous.end, interval.end) };
    } else {
      merged.push(interval);
    }
  }

  const scheduledSeconds = session.end - session.start;
  const attendedSeconds = merged.reduce((total, interval) => total + (interval.end - interval.start), 0);
  return {
    scheduledSeconds,
    attendedSeconds,
    absentSeconds: scheduledSeconds - attendedSeconds,
    thresholdBps,
    // No rounded percentages or floating point products in the eligibility decision.
    meetsThreshold: BigInt(attendedSeconds) * 10000n >= BigInt(scheduledSeconds) * BigInt(thresholdBps),
    intervals: merged,
  };
}
