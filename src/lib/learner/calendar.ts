// iCalendar (RFC 5545) feed of an enrolled learner's sessions. The event points to the course page on the platform and never carries the
// meeting link: the link is shown only inside the join window.

export type CalendarSession = { id: string; title: string; starts_at: string; ends_at: string; version: number };

const stamp = (value: string | number | Date) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
export const icsText = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Folds a content line at 75 octets, continuing with a leading space (never inside a multi-byte character). */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const out: string[] = []; let current = '', size = 0, limit = 75;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > limit) { out.push(current); current = ' '; size = 1; limit = 75; }
    current += char; size += bytes;
  }
  out.push(current);
  return out.join('\r\n');
}

export function buildIcs({ courseTitle, courseUrl, sessions, now = new Date() }: { courseTitle: string; courseUrl: string; sessions: CalendarSession[]; now?: Date }): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RAZ Training Center//Learner calendar//AR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(courseTitle)}`, 'X-WR-TIMEZONE:Asia/Riyadh'];
  for (const s of sessions) {
    lines.push('BEGIN:VEVENT', `UID:session-${s.id}@raz-training`, `DTSTAMP:${stamp(now)}`, `SEQUENCE:${Math.max(0, s.version - 1)}`,
      `DTSTART:${stamp(s.starts_at)}`, `DTEND:${stamp(s.ends_at)}`, `SUMMARY:${icsText(`${courseTitle} — ${s.title}`)}`,
      `DESCRIPTION:${icsText(`صفحة الدورة على المنصة: ${courseUrl}`)}`, `URL:${courseUrl}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
