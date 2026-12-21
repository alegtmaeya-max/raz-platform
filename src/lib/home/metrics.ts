// Types and pure helpers for the staff home page (package 11د). The numbers themselves come from public.workspace_metrics();
// nothing here recomputes them, it only formats and lays them out.

export type Delta = { direction: 'up' | 'down' | 'same' | 'none'; text: string };
export type WeekPoint = { ends_at: string; count: number };

export type Completion = {
  total: number; evaluated: number; qualified: number; issued: number; percent: number | null; truncated: boolean;
  previous_percent: number | null; delta: number | null;
};
export type Attention = {
  grading: Array<{ offering_id: string; course_title: string; pending: number; oldest: string }>;
  certificates: Array<{ offering_id: string; course_title: string; ends_at: string; ready: number }>;
  sessions: Array<{ id: string; title: string; starts_at: string; ends_at: string; offering_id: string; course_title: string; learners: number }>;
  support: { waiting: number; oldest: string | null } | null;
  undelivered?: Array<{ id: string; title: string; starts_at: string; ends_at: string; offering_id: string; course_title: string; problem: 'not_started' | 'not_ended'; trainers: string }>;
  trainer_profiles?: number;
  grading_total?: number; grading_offerings?: number; certificates_total?: number; sessions_total?: number; undelivered_total?: number;
};
export type Alerts = {
  low_fill: Array<{ offering_id: string; course_title: string; closes_at: string; occupied: number; capacity: number; occupancy_percent: number | null }>;
  incomplete: Array<{ offering_id: string; course_title: string; starts_at: string; no_trainer: boolean; no_sessions: boolean }>;
  starting_open: Array<{ offering_id: string; course_title: string; starts_at: string; closes_at: string; occupied: number; capacity: number }>;
};
export type WorkspaceMetrics = {
  now: string;
  registrations: null | {
    active_learners: { value: number; new_this_week: number };
    registrations: { this_week: number; previous_week: number };
    weekly: WeekPoint[];
    seats: { open: number; closing_72h: number; capacity: number; occupied: number; percent: number | null };
    completion: Completion;
  };
  certificates_issued: null | { this_period: number; previous_period: number };
  sessions_today: null | { count: number; next_at: string | null };
  attention: Attention | null;
  alerts: Alerts | null;
  training: null | { draft_count: number; next_offerings: Array<{ id: string; course_title: string; starts_at: string }> };
  trainer: null | { assigned: number; running: number; sessions_7d: number; grading: { count: number; oldest: string | null }; attendance_percent: number | null };
};

export const digits = (value: number) => value.toLocaleString('ar-SA-u-nu-latn');
export const percentText = (value: number | null | undefined) => (value == null ? '—' : `${digits(value)}%`);

/** ↑/↓ with the amount, never colour alone. `unit` is appended to the amount ("نقطة" for percentage points). */
export function deltaOf(current: number | null | undefined, previous: number | null | undefined, against: string, unit = ''): Delta {
  if (current == null || previous == null) return { direction: 'none', text: `لا مقارنة متاحة مع ${against}` };
  const diff = Math.round((current - previous) * 10) / 10;
  if (diff === 0) return { direction: 'same', text: `بلا تغيير عن ${against}` };
  const amount = `${digits(Math.abs(diff))}${unit ? ` ${unit}` : ''}`;
  return diff > 0 ? { direction: 'up', text: `↑ ${amount} عن ${against}` } : { direction: 'down', text: `↓ ${amount} عن ${against}` };
}

const riyadhKey = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(date);
export function dayBucket(value: string, now: Date): 'today' | 'tomorrow' | 'later' {
  const key = riyadhKey(new Date(value));
  if (key === riyadhKey(now)) return 'today';
  if (key === riyadhKey(new Date(now.getTime() + 86_400_000))) return 'tomorrow';
  return 'later';
}
export const weekEndLabel = (endsAt: string) => `الأسبوع المنتهي في ${new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'long' }).format(new Date(endsAt))}`;

/** Bars for the weekly chart in a width x height box (no text inside the SVG, so nothing shrinks below 14px). */
export function barGeometry(counts: number[], width: number, height: number, gap = 8) {
  const max = Math.max(1, ...counts);
  const slot = (width - gap * (counts.length - 1)) / counts.length;
  return counts.map((value, index) => {
    const h = value === 0 ? 2 : Math.max(4, (value / max) * height);
    // Right to left: the oldest week sits at the right edge, the latest at the left.
    const x = width - slot - (index * (slot + gap));
    return { x: Math.round(x * 100) / 100, y: Math.round((height - h) * 100) / 100, width: Math.round(slot * 100) / 100, height: Math.round(h * 100) / 100, value };
  });
}
