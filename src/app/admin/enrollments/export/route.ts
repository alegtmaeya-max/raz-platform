import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { dashboardArgs, dashboardCsv, parseDashboardSearch, type DashboardRow } from '@/lib/enrollments/input';

export const dynamic = 'force-dynamic';

/** The dashboard table as CSV with the same filters. The database checks registrations.manage, audits the export, limits its rate and says if the cap cut rows. */
export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!productModulesEnabled()) return new Response('not found', { status: 404, headers });
  const access = await readAccess();
  if (access.kind !== 'session' || access.context.must_change_password) return new Response('unauthorized', { status: 401, headers });
  if (staffAccessDecision(access.context, 'registrations.manage') !== 'allow') return new Response('forbidden', { status: 403, headers });
  const search = parseDashboardSearch(Object.fromEntries(new URL(request.url).searchParams));
  const { data, error } = await access.db.rpc('enrollment_dashboard_export', dashboardArgs(search));
  if (error) return new Response(error.code === 'PT429' ? 'too many exports' : 'export failed', { status: error.code === 'PT429' ? 429 : error.code === '42501' ? 403 : 500, headers });
  const result = (data ?? {}) as { rows?: DashboardRow[]; total?: number; truncated?: boolean };
  const rows = Array.isArray(result.rows) ? result.rows : [];
  const truncated = result.truncated === true;
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(dashboardCsv(rows, truncated ? Number(result.total) || undefined : undefined), { headers: { ...headers, 'X-Export-Truncated': truncated ? 'true' : 'false',
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="enrollments-${stamp}.csv"`, 'X-Content-Type-Options': 'nosniff' } });
}
