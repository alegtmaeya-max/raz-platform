import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { parseTrainersSearch, trainersCsv, type TrainerReportRow } from '@/lib/reports/input';

export const dynamic = 'force-dynamic';

/** The trainers report (same period and filters) as CSV. The database checks training.manage, audits the export and limits its rate. */
export async function GET(request: Request) {
  const access = await readAccess();
  const headers = { 'Cache-Control': 'no-store' };
  if (access.kind !== 'session' || access.context.must_change_password) return new Response('unauthorized', { status: 401, headers });
  if (staffAccessDecision(access.context, 'training.manage') !== 'allow') return new Response('forbidden', { status: 403, headers });
  const search = parseTrainersSearch(Object.fromEntries(new URL(request.url).searchParams));
  const { data, error } = await access.db.rpc('trainers_report_export', { from_date: search.from, to_date: search.to, trainer_filter: search.trainer || null, include_idle: search.idle });
  if (error) return new Response(error.code === 'PT429' ? 'too many exports' : 'export failed', { status: error.code === 'PT429' ? 429 : error.code === '42501' ? 403 : error.code === '22023' ? 400 : 500, headers });
  const result = (data ?? {}) as { trainers?: TrainerReportRow[]; total?: number; truncated?: boolean };
  const rows = Array.isArray(result.trainers) ? result.trainers : [];
  const truncated = result.truncated === true;
  return new Response(trainersCsv(rows, search, truncated ? Number(result.total) || undefined : undefined), { headers: { ...headers, 'X-Export-Truncated': truncated ? 'true' : 'false',
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="trainers-report-${search.from}_${search.to}.csv"` } });
}
