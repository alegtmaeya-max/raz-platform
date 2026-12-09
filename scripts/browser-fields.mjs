import { setTimeout as pause } from 'node:timers/promises';

/**
 * Fills a date + time field (Makkah time). A value typed before the page is interactive is discarded when React takes over, and the time list
 * stays disabled until the date is registered, so repeat until both values are really in place instead of waiting on a field that never changes.
 */
export async function setWhen(scope, label, date, time) {
  const dateField = scope.getByLabel(`${label} — التاريخ`, { exact: true });
  const timeField = scope.getByLabel(`${label} — الوقت`, { exact: true });
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      await dateField.fill('', { timeout: 2000 });
      await dateField.fill(date, { timeout: 2000 });
      if (await timeField.isEnabled()) {
        await timeField.selectOption(time, { timeout: 2000 });
        if (await dateField.inputValue() === date && await timeField.inputValue() === time) return;
      }
    } catch { /* The page may still be taking over; retry until the deadline. */ }
    if (Date.now() > deadline) { const error = new Error(`Date field ${label} did not register`); error.name = 'DateFieldNotRegistered'; throw error; }
    await pause(250);
  }
}
