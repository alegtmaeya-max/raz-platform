import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { verificationUrl } from '@/lib/product/certificate-server';
import { certificatePdfResponse, pdfCertificateOf, pdfError, type StoredCertificate } from '@/lib/product/certificate-pdf-server';
import { UUID_PATTERN } from '@/lib/training/validation';

export const dynamic = 'force-dynamic';
const PART_SIZE = 50;

/** Print file: the issued certificates of one offering, 50 per file (?offering=<id>&part=<n>), one page each. Audited and rate limited in the database. */
export async function GET(request: Request) {
  if (!productModulesEnabled()) return pdfError(404, 'غير موجود');
  const params = new URL(request.url).searchParams;
  const offering = params.get('offering') ?? '', part = Number(params.get('part') ?? '1');
  if (!UUID_PATTERN.test(offering) || !Number.isInteger(part) || part < 1 || part > 200) return pdfError(400, 'طلب غير صحيح');
  const access = await readAccess();
  if (access.kind !== 'session' || access.context.must_change_password) return pdfError(401, 'سجّل الدخول أولًا');
  if (staffAccessDecision(access.context, 'certificates.issue') !== 'allow') return pdfError(403, 'ليست لديك صلاحية');
  const { data, error } = await access.db.rpc('certificate_bulk_read', { target_offering: offering, part_number: part, part_size: PART_SIZE });
  if (error) {
    if (error.code === 'PT429') return pdfError(429, 'تكررت طلبات ملف الطباعة. حاول بعد دقائق.');
    return pdfError(error.code === '42501' ? 403 : error.code === '22023' ? 400 : 503, 'تعذر تجهيز ملف الطباعة');
  }
  const certificates = (data?.certificates ?? []) as Array<StoredCertificate & { id: string }>;
  if (certificates.length === 0) return pdfError(404, 'لا توجد شهادات صادرة في هذا الجزء');
  const items = [];
  for (const certificate of certificates) items.push(pdfCertificateOf(certificate, await verificationUrl(certificate.verification_code)));
  return certificatePdfResponse(access.db, items, `raz-certificates-${offering.slice(0, 8)}-part${part}.pdf`);
}
