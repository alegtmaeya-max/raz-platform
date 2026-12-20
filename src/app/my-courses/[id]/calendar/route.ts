import { readAccess } from '@/lib/access/server';
import { siteOrigin } from '@/lib/indexing';
import { buildIcs, type CalendarSession } from '@/lib/learner/calendar';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** .ics of one session (?session=) or of every session of the offering, for an enrolled learner only. The event links to the course page, not the meeting. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'Cache-Control': 'no-store' };
  if (!UUID.test(id)) return new Response('not found', { status: 404, headers });
  const url = new URL(request.url);
  const session = url.searchParams.get('session');
  if (session !== null && !UUID.test(session)) return new Response('not found', { status: 404, headers });
  const access = await readAccess();
  if (access.kind !== 'session' || access.context.must_change_password) return new Response('unauthorized', { status: 401, headers });
  const { data, error } = await access.db.rpc('learner_calendar', { target_offering: id, target_session: session });
  if (error) return new Response(error.code === '42501' ? 'forbidden' : 'calendar failed', { status: error.code === '42501' ? 403 : 500, headers });
  const result = data as { course_title?: string; sessions?: CalendarSession[] } | null;
  const sessions = Array.isArray(result?.sessions) ? result.sessions : [];
  if (!result?.course_title || !sessions.length) return new Response('not found', { status: 404, headers });
  const origin = siteOrigin() ?? url.origin;
  const body = buildIcs({ courseTitle: result.course_title, courseUrl: `${origin}/my-courses/${id}`, sessions });
  return new Response(body, { headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': `attachment; filename="${session ? `session-${session.slice(0, 8)}` : `course-${id.slice(0, 8)}`}.ics"` } });
}
