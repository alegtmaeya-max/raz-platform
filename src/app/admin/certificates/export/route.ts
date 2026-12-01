import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { certificatesCsv, parseCertificateSearch } from '@/lib/product/certificate-admin';
import { productModulesEnabled } from '@/lib/product/config';

export const dynamic = 'force-dynamic';

/** Certificate log as CSV. The database checks certificates.issue, audits the export and limits how often it runs. */
export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!productModulesEnabled()) return new Response('not found', { status: 404, headers });
  const access = await readAccess();
  if (access.kind !== 'session' || access.context.must_change_password) return new Response('unauthorized', { status: 401, headers });
  if (staffAccessDecision(access.context, 'certificates.issue') !== 'allow') return new Response('forbidden', { status: 403, headers });
  const search = parseCertificateSearch(Object.fromEntries(new URL(request.url).searchParams));
  const { data, error } = await access.db.rpc('certificate_export', { offering_filter: search.offering || null, status_filter: search.status });
  if (error) return new Response(error.code === 'PT429' ? 'too many exports' : 'export failed', { status: error.code === 'PT429' ? 429 : 500, headers });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(certificatesCsv(Array.isArray(data) ? data : []), {
    headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="certificates-${stamp}.csv"`, 'X-Content-Type-Options': 'nosniff' },
  });
}
