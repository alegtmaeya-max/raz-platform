import { notFound } from 'next/navigation';
import { formatMakkahDate } from '@/lib/catalog-data';
import { productModulesEnabled } from '@/lib/product/config';
import { verifyCertificate } from '@/lib/product/certificate-server';
import '@/components/product/certificate.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'التحقق من شهادة', robots: { index: false, follow: false } };
export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  if (!productModulesEnabled()) notFound();
  const { code } = await searchParams;
  const input = typeof code === 'string' ? code : '';
  const result = input ? await verifyCertificate(input) : null;
  return <main id="main" tabIndex={-1} className="container section">
    <div className="page-heading"><span className="eyebrow">مركز راز للتدريب</span><h1>التحقق من شهادة</h1><p>أدخل رمز التحقق المطبوع على الشهادة أو امسح رمز QR.</p></div>
    <form method="get" action="/verify" className="panel product-form">
      <label htmlFor="code">رمز التحقق</label>
      <input id="code" name="code" dir="ltr" inputMode="text" autoComplete="off" spellCheck={false} maxLength={80} required defaultValue={input} placeholder="XXXX-XXXX-XXXX" />
      <button className="button" type="submit">تحقق</button>
    </form>
    <div aria-live="polite">
      {result?.kind === 'invalid' && <p role="alert" className="product-error">صيغة الرمز غير صحيحة. يتكون الرمز من 12 حرفًا ورقمًا لاتينيًا مثل XXXX-XXXX-XXXX.</p>}
      {result?.kind === 'not_found' && <section className="panel verify-result revoked"><h2>لم نجد شهادة بهذا الرمز</h2><p>تأكد من كتابة الرمز كما هو مطبوع، أو تواصل مع المركز.</p></section>}
      {result?.kind === 'unavailable' && <p role="alert" className="product-error">تعذر التحقق الآن. حاول لاحقًا.</p>}
      {result?.kind === 'found' && <section className={`panel verify-result${result.value.status === 'revoked' ? ' revoked' : ''}`}>
        <h2>{result.value.status === 'issued' ? 'شهادة صحيحة وسارية' : 'هذه الشهادة ملغاة'}</h2>
        <dl>
          <dt>اسم المتدرب</dt><dd>{result.value.learner_name}</dd>
          <dt>الدورة</dt><dd>{result.value.course_title}</dd>
          <dt>تاريخ انتهاء الدورة</dt><dd>{formatMakkahDate(result.value.offering_ends_at)}</dd>
          {result.value.certificate_number && <><dt>رقم الشهادة</dt><dd dir="ltr">{result.value.certificate_number}</dd></>}
          <dt>تاريخ الإصدار</dt><dd>{formatMakkahDate(result.value.issued_at)}</dd>
          {result.value.revoked_at && <><dt>تاريخ الإلغاء</dt><dd>{formatMakkahDate(result.value.revoked_at)}</dd></>}
        </dl>
      </section>}
    </div>
  </main>;
}
