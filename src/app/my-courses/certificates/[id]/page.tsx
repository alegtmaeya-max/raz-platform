import Link from 'next/link';
import { notFound } from 'next/navigation';
import { UUID_PATTERN } from '@/lib/training/validation';
import { readMyCertificates, qrSvg, verificationUrl } from '@/lib/product/certificate-server';
import { CertificateSheet } from '@/components/product/certificate-sheet';
import { PrintButton } from '@/components/product/print-button';
import { CopyButton } from '@/components/product/copy-button';
import { formatCertificateCode } from '@/lib/product/certificates';
import '@/components/product/certificate.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'شهادة إتمام' };
export default async function CertificatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  const certificate = (await readMyCertificates()).find(c => c.id === id);
  if (!certificate) notFound();
  const url = await verificationUrl(certificate.verification_code);
  const qr = await qrSvg(url);
  const s = certificate.snapshot;
  return <main id="main" tabIndex={-1} className="container section">
    <div className="certificate-actions no-print"><Link href="/my-courses/certificates">العودة إلى شهاداتي</Link><a className="button" href={`/my-courses/certificates/${certificate.id}/pdf`}>تنزيل PDF</a><PrintButton />
      <CopyButton text={formatCertificateCode(certificate.verification_code)} label="نسخ رمز التحقق" done="نُسخ رمز التحقق" />
      <CopyButton text={url} label="نسخ رابط التحقق" done="نُسخ رابط التحقق" /></div>
    <p className="hint no-print">أي شخص معه رمز التحقق أو الرابط يستطيع التأكد من صحة شهادتك من صفحة التحقق العامة.</p>
    <CertificateSheet data={{ learnerName: s.learner_name, courseTitle: s.course_title, startsAt: s.offering_starts_at, endsAt: s.offering_ends_at, issuedAt: certificate.issued_at, number: certificate.certificate_number, code: certificate.verification_code, revoked: certificate.status === 'revoked', qr, hours: s.hours, template: s.template?.content }} />
  </main>;
}
