import { isAboutId } from '@/lib/about/data';
import { readAboutFile } from '@/lib/about/documents';

// A visitor never gets a permanent link to the storage object: this route checks that the document is published (and that
// downloading is allowed when asked for) and then sends the browser to a five-minute signed address.
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isAboutId(id)) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const download = new URL(request.url).searchParams.get('download') === '1';
  const file = await readAboutFile(id, download);
  if (!file) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return new Response(null, { status: 302, headers: { Location: file.url, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
}
