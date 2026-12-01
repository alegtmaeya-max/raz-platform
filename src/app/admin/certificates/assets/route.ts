import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { ImageRejected, MAX_UPLOAD_BYTES, shrinkToWebp, type ImageKind } from '@/lib/product/certificate-image';

export const dynamic = 'force-dynamic';
const json = (body: unknown, status: number) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** Upload of a logo or signature: validated by content, shrunk to WebP on the server, then saved through the database function. */
export async function POST(request: Request) {
  if (!productModulesEnabled()) return json({ error: 'وحدة الشهادات غير مفعلة.' }, 404);
  // Cookie-authenticated upload: refuse anything that did not come from this site's own pages.
  const origin = request.headers.get('origin'), host = request.headers.get('host');
  if (!origin || !host || new URL(origin).host !== host) return json({ error: 'طلب غير مقبول.' }, 403);
  const access = await readAccess();
  if (access.kind !== 'session' || access.context.must_change_password) return json({ error: 'سجّل الدخول أولًا.' }, 401);
  if (staffAccessDecision(access.context, 'certificates.issue') !== 'allow') return json({ error: 'لا تملك صلاحية الشهادات.' }, 403);
  const length = Number(request.headers.get('content-length') ?? 0);
  if (!Number.isFinite(length) || length > MAX_UPLOAD_BYTES + 64 * 1024) return json({ error: 'حجم الصورة يجب أن يكون أقل من 4 ميغابايت.' }, 413);
  let form: FormData;
  try { form = await request.formData(); } catch { return json({ error: 'الطلب غير مفهوم.' }, 400); }
  const kind = form.get('kind'), file = form.get('file'), rawLabel = form.get('label');
  if ((kind !== 'logo' && kind !== 'signature') || !(file instanceof File)) return json({ error: 'اختر نوع الصورة وملفها.' }, 400);
  const label = (typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel : file.name.replace(/\.[^.]+$/, '')).trim().slice(0, 80) || 'صورة';
  let shrunk;
  try { shrunk = await shrinkToWebp(Buffer.from(await file.arrayBuffer()), kind as ImageKind); }
  catch (error) { return json({ error: error instanceof ImageRejected ? error.message : 'تعذّرت معالجة الصورة.' }, 422); }
  const { data, error } = await access.db.rpc('certificate_asset_save', { kind, label, data_base64: shrunk.base64, width: shrunk.width, height: shrunk.height });
  if (error || !data || typeof data.id !== 'string') {
    return json({ error: error?.code === 'PT429' ? 'رفعت صورًا كثيرة. انتظر دقائق ثم حاول مجددًا.' : 'لم تُحفظ الصورة. حاول مجددًا.' }, error?.code === 'PT429' ? 429 : 500);
  }
  return json({ id: data.id, kind, label, width: shrunk.width, height: shrunk.height, bytes: shrunk.bytes, created_at: new Date().toISOString() }, 200);
}
