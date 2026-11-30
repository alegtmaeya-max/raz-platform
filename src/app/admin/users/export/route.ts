import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { parseUserSearch, traineesCsv } from '@/lib/admin-users/input';

export const dynamic = 'force-dynamic';

/** Trainee list as CSV. The database checks users.view, audits the export and limits how often it runs. */
export async function GET(request: Request) {
  const access = await readAccess();
  const headers = { 'Cache-Control': 'no-store' };
  if (access.kind !== 'session' || access.context.must_change_password) return new Response('unauthorized', { status: 401, headers });
  if (staffAccessDecision(access.context, 'users.view') !== 'allow') return new Response('forbidden', { status: 403, headers });
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const search = parseUserSearch(params);
  const { data, error } = await access.db.rpc('admin_trainees_export', { search_text: search.q, status_filter: search.status });
  if (error) return new Response(error.code === 'PT429' ? 'too many exports' : 'export failed', { status: error.code === 'PT429' ? 429 : 500, headers });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(traineesCsv(Array.isArray(data) ? data : []), {
    headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="trainees-${stamp}.csv"`, 'X-Content-Type-Options': 'nosniff' },
  });
}
