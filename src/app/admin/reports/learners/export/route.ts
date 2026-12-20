import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { parseLearnerSearch } from '@/lib/learners/input';
import { learnersReportCsv, type LearnerReportRow } from '@/lib/reports/input';

export const dynamic = 'force-dynamic';

/** The learners report (same search and filters, every page) as CSV. The database checks registrations.manage, audits the export, limits its rate and its size. */
export async function GET(request: Request) {
  const access = await readAccess();
  const headers = { 'Cache-Control': 'no-store' };
  if (access.kind !== 'session' || access.context.must_change_password) return new Response('unauthorized', { status: 401, headers });
  if (staffAccessDecision(access.context, 'registrations.manage') !== 'allow') return new Response('forbidden', { status: 403, headers });
  const search = parseLearnerSearch(Object.fromEntries(new URL(request.url).searchParams));
  const { data, error } = await access.db.rpc('learners_report_export', { search_text: search.q, course_filter: search.course || null, offering_filter: search.offering || null, status_filter: search.status });
  if (error) return new Response(error.code === 'PT429' ? 'too many exports' : 'export failed', { status: error.code === 'PT429' ? 429 : error.code === '42501' ? 403 : error.code === '22023' ? 400 : 500, headers });
  const result = (data ?? {}) as { rows?: LearnerReportRow[]; total?: number; truncated?: boolean };
  const rows = Array.isArray(result.rows) ? result.rows : [];
  const truncated = result.truncated === true;
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(learnersReportCsv(rows, truncated ? Number(result.total) || undefined : undefined), { headers: { ...headers, 'X-Export-Truncated': truncated ? 'true' : 'false',
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="learners-report-${stamp}.csv"` } });
}
