export function normalizeSaudiMobile(input: string): string | null {
  let value = input.trim().replace(/[٠-٩]/g, (n) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(n)))
    .replace(/[۰-۹]/g, (n) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(n))).replace(/[\s()-]/g, '');
  if (/^05\d{8}$/.test(value)) value = '+966' + value.slice(1);
  if (/^9665\d{8}$/.test(value)) value = '+' + value;
  return /^\+9665\d{8}$/.test(value) ? value : null;
}

// Eligibility compares raw integer durations, never a rounded display percentage.
// Threshold is in basis points (8000 = 80%). Attendance import must merge overlaps first.
export function meetsAttendance(attendedSeconds: number, requiredSeconds: number, thresholdBps = 8000) {
  if (![attendedSeconds, requiredSeconds, thresholdBps].every(Number.isSafeInteger)
    || attendedSeconds < 0 || requiredSeconds <= 0 || thresholdBps < 0 || thresholdBps > 10000) return false;
  return BigInt(attendedSeconds) * 10000n >= BigInt(requiredSeconds) * BigInt(thresholdBps);
}
