import Image from 'next/image';
import { formatCertificateDate } from '@/lib/catalog-data';
import { formatCertificateCode } from '@/lib/product/certificates';
import { assetUrl, bodyLines, templateValueMap, type TemplateContent } from '@/lib/product/certificate-template';

export type CertificateSheetData = {
  learnerName: string; courseTitle: string; startsAt: string; endsAt: string; issuedAt: string;
  number: string | null; code: string; revoked: boolean; qr: string; hours?: number | null;
  /** The template stored with the certificate. Without one the built-in sheet is shown, marked as an internal form. */
  template?: TemplateContent | null;
  /** Editor preview: show «معاينة» instead of the internal-form mark, and a placeholder where the QR code goes. */
  preview?: boolean;
};

const Qr = ({ qr, preview }: { qr: string; preview?: boolean }) => preview
  ? <div className="certificate-qr certificate-qr-sample" aria-hidden="true">QR</div>
  : <div className="certificate-qr" role="img" aria-label="رمز QR لصفحة التحقق من الشهادة" dangerouslySetInnerHTML={{ __html: qr }} />;

/** The printable certificate. One component for the learner, for staff and for the editor preview, so what staff see is what the learner prints. */
export function CertificateSheet({ data }: { data: CertificateSheetData }) {
  const t = data.template;
  const revoked = data.revoked ? ' certificate-revoked' : '';
  if (!t) return <article className={`certificate-sheet${revoked}`} aria-label="شهادة إتمام">
    <span className="certificate-draft-mark">{data.preview ? 'معاينة' : 'نموذج داخلي حتى اعتماد قالب المركز'}</span>
    <header><Image src="/raz-logo.png" alt="" width={72} height={72} priority /><div><strong>مركز راز للتدريب</strong></div></header>
    <div className="certificate-body">
      <h1 className="certificate-title">شهادة إتمام</h1>
      <p>يشهد مركز راز للتدريب بأن</p>
      <p className="certificate-name">{data.learnerName}</p>
      <p>قد أتمّ متطلبات الدورة التدريبية</p>
      <p className="certificate-course">{data.courseTitle}</p>
      <p>المنعقدة من {formatCertificateDate(data.startsAt)} إلى {formatCertificateDate(data.endsAt)}</p>
    </div>
    <footer>
      <div><p>تاريخ الإصدار: {formatCertificateDate(data.issuedAt)}</p>{data.number && <p>رقم الشهادة: <code dir="ltr">{data.number}</code></p>}<p>رمز التحقق: <code dir="ltr">{formatCertificateCode(data.code)}</code></p></div>
      <Qr qr={data.qr} preview={data.preview} />
    </footer>
  </article>;

  const lines = bodyLines(t.body, templateValueMap({ learnerName: data.learnerName, courseTitle: data.courseTitle, hours: data.hours, startsAt: data.startsAt, endsAt: data.endsAt, number: data.number }));
  return <article className={`certificate-sheet certificate-templated certificate-${t.orientation}${revoked}`} aria-label="شهادة إتمام">
    {data.preview && <span className="certificate-draft-mark">معاينة</span>}
    <header>
      {t.logo_asset_id && /* eslint-disable-next-line @next/next/no-img-element */ <img className="certificate-logo" src={assetUrl(t.logo_asset_id)} alt="" width={96} height={96} />}
      <div><strong>{t.institution_name}</strong>{t.license_number && <small>رقم الترخيص: <bdi>{t.license_number}</bdi></small>}</div>
    </header>
    <div className="certificate-body">
      <h1 className="certificate-title">{t.title}</h1>
      {lines.map((segments, i) => <p key={i}>{segments.map((s, j) => s.variable === '{اسم_المتدرب}' ? <span key={j} className="certificate-name">{s.text}</span>
        : s.variable === '{اسم_الدورة}' ? <span key={j} className="certificate-course">{s.text}</span> : <span key={j}>{s.text}</span>)}</p>)}
    </div>
    {t.signatories.length > 0 && <ul className="certificate-signatories">{t.signatories.map((s, i) => <li key={i}>
      {s.asset_id ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={assetUrl(s.asset_id)} alt="" width={160} height={64} /> : <span className="certificate-signature-space" />}
      <strong>{s.name}</strong><span>{s.title}</span></li>)}</ul>}
    <footer>
      <div><p>تاريخ الإصدار: {formatCertificateDate(data.issuedAt)}</p>{data.number && <p>رقم الشهادة: <code dir="ltr">{data.number}</code></p>}<p>رمز التحقق: <code dir="ltr">{formatCertificateCode(data.code)}</code></p></div>
      <Qr qr={data.qr} preview={data.preview} />
    </footer>
  </article>;
}
