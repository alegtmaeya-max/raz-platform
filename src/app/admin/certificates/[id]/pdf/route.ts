import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { verificationUrl } from '@/lib/product/certificate-server';
import { certificatePdfResponse, pdfCertificateOf, pdfError, type StoredCertificate } from '@/lib/product/certificate-pdf-server';
import { UUID_PATTERN } from '@/lib/training/validation';

export const dynamic = 'force-dynamic';

/** Any certificate as a PDF for staff with certificates.issue (certificate_detail checks the permission again). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) return pdfError(404, 'غير موجود');
  const access = await readAccess();
  if (access.kind !== 'session' || access.context.must_change_password) return pdfError(401, 'سجّل الدخول أولًا');
  if (staffAccessDecision(access.context, 'certificates.issue') !== 'allow') return pdfError(403, 'ليست لديك صلاحية');
  const { data, error } = await access.db.rpc('certificate_detail', { target: id });
  if (error) return pdfError(error.code === '42501' ? 403 : error.code === '22023' ? 404 : 503, 'تعذر تحميل الشهادة');
  const certificate = data?.certificate as StoredCertificate | undefined;
  if (!certificate?.snapshot) return pdfError(404, 'غير موجود');
  return certificatePdfResponse(access.db, [pdfCertificateOf(certificate, await verificationUrl(certificate.verification_code))], `raz-certificate-${certificate.certificate_number ?? certificate.verification_code}.pdf`);
}
