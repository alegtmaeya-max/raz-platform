import Link from 'next/link';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { formatMakkahDate } from '@/lib/catalog-data';
import { UUID_PATTERN } from '@/lib/training/validation';
import { readMyCertificates, qrSvg, verificationUrl } from '@/lib/product/certificate-server';
import { formatCertificateCode } from '@/lib/product/certificates';
import { PrintButton } from '@/components/product/print-button';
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
    <div className="certificate-actions no-print"><Link href="/my-courses/certificates">العودة إلى شهاداتي</Link><PrintButton /></div>
    <article className={`certificate-sheet${certificate.status === 'revoked' ? ' certificate-revoked' : ''}`} aria-label="شهادة إتمام">
      <span className="certificate-draft-mark">نموذج داخلي حتى اعتماد قالب المركز</span>
      <header><Image src="/raz-logo.png" alt="" width={72} height={72} priority /><div><strong>مركز راز للتدريب</strong></div></header>
      <div className="certificate-body">
        <h1 className="certificate-title">شهادة إتمام</h1>
        <p>يشهد مركز راز للتدريب بأن</p>
        <p className="certificate-name">{s.learner_name}</p>
        <p>قد أتمّ متطلبات الدورة التدريبية</p>
        <p className="certificate-course">{s.course_title}</p>
        <p>المنعقدة من {formatMakkahDate(s.offering_starts_at)} إلى {formatMakkahDate(s.offering_ends_at)}</p>
      </div>
      <footer>
        <div><p>تاريخ الإصدار: {formatMakkahDate(certificate.issued_at)}</p>{certificate.certificate_number && <p>رقم الشهادة: <code dir="ltr">{certificate.certificate_number}</code></p>}<p>رمز التحقق: <code dir="ltr">{formatCertificateCode(certificate.verification_code)}</code></p><p>للتحقق امسح الرمز أو افتح صفحة التحقق في موقع المركز.</p></div>
        <div className="certificate-qr" role="img" aria-label="رمز QR لصفحة التحقق من الشهادة" dangerouslySetInnerHTML={{ __html: qr }} />
      </footer>
    </article>
  </main>;
}
