import { readAccess } from '@/lib/access/server';
import { productModulesEnabled } from '@/lib/product/config';
import { verificationUrl } from '@/lib/product/certificate-server';
import { certificatePdfResponse, pdfCertificateOf, pdfError } from '@/lib/product/certificate-pdf-server';
import type { LearnerCertificate } from '@/lib/product/certificates';
import { UUID_PATTERN } from '@/lib/training/validation';

export const dynamic = 'force-dynamic';

/** The learner's own certificate as a PDF. certificate_mine returns only the signed-in learner's certificates. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) return pdfError(404, 'غير موجود');
  const access = await readAccess();
  if (access.kind !== 'session' || access.context.must_change_password || access.context.status === 'disabled' || !access.context.session_valid) return pdfError(401, 'سجّل الدخول أولًا');
  const { data, error } = await access.db.rpc('certificate_mine');
  if (error || !Array.isArray(data)) return pdfError(503, 'تعذر تحميل الشهادة. أعد المحاولة بعد قليل.');
  const certificate = (data as LearnerCertificate[]).find((c) => c.id === id);
  if (!certificate) return pdfError(404, 'غير موجود');
  return certificatePdfResponse(access.db, [pdfCertificateOf(certificate, await verificationUrl(certificate.verification_code))], `raz-certificate-${certificate.certificate_number ?? certificate.verification_code}.pdf`);
}
