import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { UUID_PATTERN } from '@/lib/training/validation';
import { reportCsv, type OfferingReport } from '@/lib/enrollments/input';

export const dynamic = 'force-dynamic';

/** The roster of one offering as CSV. The database checks registrations.manage, audits the export and limits its rate. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'Cache-Control': 'no-store' };
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) return new Response('not found', { status: 404, headers });
  const access = await readAccess();
  if (access.kind !== 'session' || access.context.must_change_password) return new Response('unauthorized', { status: 401, headers });
  if (staffAccessDecision(access.context, 'registrations.manage') !== 'allow') return new Response('forbidden', { status: 403, headers });
  const { data, error } = await access.db.rpc('offering_report_export', { target_offering: id, export_kind: 'csv' });
  if (error) return new Response(error.code === 'PT429' ? 'too many exports' : error.code === '22023' ? 'not found' : 'export failed',
    { status: error.code === 'PT429' ? 429 : error.code === '22023' ? 404 : error.code === '42501' ? 403 : 500, headers });
  const report = data as OfferingReport;
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(reportCsv(report), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="offering-report-${stamp}.csv"`, 'X-Content-Type-Options': 'nosniff' } });
}
