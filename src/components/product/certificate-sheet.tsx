import Image from 'next/image';
import { formatMakkahDate } from '@/lib/catalog-data';
import { formatCertificateCode } from '@/lib/product/certificates';

export type CertificateSheetData = {
  learnerName: string; courseTitle: string; startsAt: string; endsAt: string; issuedAt: string;
  number: string | null; code: string; revoked: boolean; qr: string;
};

/** The printable certificate. One component for the learner and for staff, so the staff preview is exactly what the learner prints. */
export function CertificateSheet({ data }: { data: CertificateSheetData }) {
  return <article className={`certificate-sheet${data.revoked ? ' certificate-revoked' : ''}`} aria-label="شهادة إتمام">
    <span className="certificate-draft-mark">نموذج داخلي حتى اعتماد قالب المركز</span>
    <header><Image src="/raz-logo.png" alt="" width={72} height={72} priority /><div><strong>مركز راز للتدريب</strong></div></header>
    <div className="certificate-body">
      <h1 className="certificate-title">شهادة إتمام</h1>
      <p>يشهد مركز راز للتدريب بأن</p>
      <p className="certificate-name">{data.learnerName}</p>
      <p>قد أتمّ متطلبات الدورة التدريبية</p>
      <p className="certificate-course">{data.courseTitle}</p>
      <p>المنعقدة من {formatMakkahDate(data.startsAt)} إلى {formatMakkahDate(data.endsAt)}</p>
    </div>
    <footer>
      <div><p>تاريخ الإصدار: {formatMakkahDate(data.issuedAt)}</p>{data.number && <p>رقم الشهادة: <code dir="ltr">{data.number}</code></p>}<p>رمز التحقق: <code dir="ltr">{formatCertificateCode(data.code)}</code></p></div>
      <div className="certificate-qr" role="img" aria-label="رمز QR لصفحة التحقق من الشهادة" dangerouslySetInnerHTML={{ __html: data.qr }} />
    </footer>
  </article>;
}
