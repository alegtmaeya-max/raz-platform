// Mirrors private.meeting_url_allowed in the database, which is the authority and repeats this check.
// Kept outside actions.ts because a 'use server' module may only export async functions.
const MEETING_HOSTS = /^([a-z0-9-]+\.)*(zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com)$/i;

export function meetingLinkAllowed(link: string): boolean {
  if (link.length < 12 || link.length > 500 || /\s/.test(link)) return false;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.pathname.length > 1 && MEETING_HOSTS.test(url.hostname);
  } catch { return false; }
}

export type SessionMeeting = { session_id: string; has_link: boolean; opens_at: string; url: string | null };
export const isSessionMeeting = (v: unknown): v is SessionMeeting => Boolean(v) && typeof v === 'object'
  && typeof (v as SessionMeeting).session_id === 'string' && typeof (v as SessionMeeting).has_link === 'boolean'
  && typeof (v as SessionMeeting).opens_at === 'string' && ((v as SessionMeeting).url === null || typeof (v as SessionMeeting).url === 'string');
