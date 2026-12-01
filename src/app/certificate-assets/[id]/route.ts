import { readAccess } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from '@/lib/product/config';

export const dynamic = 'force-dynamic';

/**
 * A logo or signature image used by a certificate template. The database decides who may read it: staff with certificates.issue, or the
 * learner whose own certificate stores a template that uses it. Images never change once saved, so the browser may keep them.
 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) return new Response('not found', { status: 404, headers });
  const access = await readAccess();
  if (access.kind !== 'session') return new Response('unauthorized', { status: 401, headers });
  const { data, error } = await access.db.rpc('certificate_asset_read', { target: id });
  if (error || !data || typeof data.data_base64 !== 'string' || data.content_type !== 'image/webp') {
    return new Response('not found', { status: error?.code === '42501' ? 403 : 404, headers });
  }
  return new Response(Buffer.from(data.data_base64, 'base64'), {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Content-Disposition': 'inline' },
  });
}
