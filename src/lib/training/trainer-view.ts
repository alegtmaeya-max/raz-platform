// What a trainer needs first: the batches running now, the next ones, and the next session of one batch.
// Pure functions over data the pages already load, so the order and the wording are testable without a database.
import type { TrainingStatus } from './types';

export type TrainerOffering = { id: string; course_title: string; starts_at: string; ends_at: string; status: TrainingStatus };
export type SessionTime = { id: string; title: string; starts_at: string; ends_at: string; active?: boolean };

const ZONE = 'Asia/Riyadh';
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayNumber = (value: Date) => Math.floor(Date.parse(`${dayKey.format(value)}T00:00:00Z`) / 86_400_000);

/** Running now first (nearest end first), then upcoming (nearest start first), then finished (latest first). Archived batches count as finished. */
export function groupTrainerOfferings(rows: TrainerOffering[], now: Date = new Date()) {
  const t = now.getTime();
  const live: TrainerOffering[] = [];
  const upcoming: TrainerOffering[] = [];
  const past: TrainerOffering[] = [];
  for (const row of rows) {
    const start = Date.parse(row.starts_at);
    const end = Date.parse(row.ends_at);
    if (row.status === 'archived' || end < t) past.push(row);
    else if (start > t) upcoming.push(row);
    else live.push(row);
  }
  live.sort((a, b) => Date.parse(a.ends_at) - Date.parse(b.ends_at));
  upcoming.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  past.sort((a, b) => Date.parse(b.ends_at) - Date.parse(a.ends_at));
  return { live, upcoming, past };
}

/** The session happening now, or else the nearest one that has not started. Inactive sessions are ignored. */
export function nextSession(sessions: SessionTime[], now: Date = new Date()): { session: SessionTime; inProgress: boolean } | null {
  const t = now.getTime();
  const open = sessions.filter(s => s.active !== false && Date.parse(s.ends_at) > t).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const first = open[0];
  if (!first) return null;
  return { session: first, inProgress: Date.parse(first.starts_at) <= t };
}

/** «الآن» أو «اليوم» أو «غدًا» أو «بعد 3 أيام», counted in Makkah calendar days. */
export function whenLabel(start: string, now: Date = new Date(), inProgress = false): string {
  if (inProgress) return 'الآن';
  const days = dayNumber(new Date(start)) - dayNumber(now);
  if (days <= 0) return 'اليوم';
  if (days === 1) return 'غدًا';
  if (days === 2) return 'بعد يومين';
  return days <= 10 ? `بعد ${days} أيام` : `بعد ${days} يومًا`;
}
