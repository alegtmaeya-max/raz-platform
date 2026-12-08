import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { formatMakkahDate } from '@/lib/catalog-data';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from '@/lib/product/config';
import { resendCertificateNotice, revokeCertificate } from '@/lib/product/certificate-actions';
import { qrSvg, verificationUrl } from '@/lib/product/certificate-server';
import { formatCertificateCode } from '@/lib/product/certificates';
import { HISTORY_LABELS, isCertificateDetail } from '@/lib/product/certificate-admin';
import { CertificateSheet } from '@/components/product/certificate-sheet';
import { ActionForm } from '@/components/product/action-form';
import { PrintButton } from '@/components/product/print-button';
import '@/components/product/certificate.css';
import '@/components/users/user-admin.css';
export const metadata = { title: 'تفاصيل الشهادة' };
export const dynamic = 'force-dynamic';

export default async function CertificateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) notFound();
  const { db } = await requireStaff('certificates.issue');
  const { data, error } = await db.rpc('certificate_detail', { target: id });
  if (error?.code === '22023') notFound();
  if (error || !isCertificateDetail(data)) throw new Error('Certificate could not be loaded');
  const { certificate: c, learner, offering, history } = data;
  const url = await verificationUrl(c.verification_code);
  const qr = await qrSvg(url);
  const s = c.snapshot;
  const revoked = c.status === 'revoked';
  return <>
    <div className="page-heading no-print"><span className="eyebrow">الشهادات</span><h1>{s.learner_name}</h1>
      <p>{s.course_title} · <span className={`role-badge ${revoked ? 'disabled' : ''}`}>{revoked ? 'ملغاة' : 'سارية'}</span></p></div>
    <div className="actions no-print"><Link className="button secondary" href="/admin/certificates">كل الشهادات</Link>
      <Link className="button secondary" href={`/admin/certificates/offerings/${offering.id}`}>جدول الدفعة</Link><a className="button secondary" href={`/admin/certificates/${c.id}/pdf`}>تنزيل PDF</a><PrintButton /></div>
    <CertificateSheet data={{ learnerName: s.learner_name, courseTitle: s.course_title, startsAt: s.offering_starts_at, endsAt: s.offering_ends_at,
      issuedAt: c.issued_at, number: c.certificate_number, code: c.verification_code, revoked, qr, hours: s.hours, template: s.template?.content }} />
    <div className="user-detail-grid no-print">
      <section className="panel" aria-labelledby="cert-facts"><h2 id="cert-facts">البيانات</h2>
        <dl>
          <dt>المتدرب</dt><dd><Link href={`/admin/users/${learner.user_id}`}>{learner.full_name}</Link>{learner.email && <> · <bdi>{learner.email}</bdi></>}</dd>
          <dt>رقم الشهادة</dt><dd>{c.certificate_number ? <code dir="ltr">{c.certificate_number}</code> : 'لا رقم (شهادة قديمة)'}</dd>
          <dt>رمز التحقق</dt><dd><code dir="ltr">{formatCertificateCode(c.verification_code)}</code></dd>
          <dt>رابط التحقق</dt><dd><a href={url} dir="ltr">{url}</a></dd>
          <dt>صدرت</dt><dd>{formatMakkahDate(c.issued_at, true)}{c.issued_by_name && <> بواسطة {c.issued_by_name}</>}</dd>
          <dt>سبب الإصدار</dt><dd>{c.issue_reason}</dd>
          {revoked && c.revoked_at && <><dt>أُلغيت</dt><dd>{formatMakkahDate(c.revoked_at, true)}{c.revoked_by_name && <> بواسطة {c.revoked_by_name}</>}</dd>
            <dt>سبب الإلغاء</dt><dd>{c.revoke_reason}</dd></>}
        </dl>
      </section>
      <section className="panel" aria-labelledby="cert-history"><h2 id="cert-history">السجل</h2>
        <ol>{history.map((h, index) => <li key={`${h.created_at}-${index}`}><strong>{HISTORY_LABELS[h.action] ?? h.action}</strong>
          {' '}· {formatMakkahDate(h.created_at, true)}{h.actor_name && <> · {h.actor_name}</>}{h.reason && <><br /><small>{h.reason}</small></>}</li>)}</ol>
        {c.eligibility && typeof c.eligibility.attended_seconds === 'number' && typeof c.eligibility.scheduled_seconds === 'number' && c.eligibility.scheduled_seconds > 0 &&
          <p className="hint">وقت الحضور لحظة الإصدار: {Math.round(c.eligibility.attended_seconds / 60).toLocaleString('ar-SA')} من {Math.round(c.eligibility.scheduled_seconds / 60).toLocaleString('ar-SA')} دقيقة.</p>}
      </section>
    </div>
    {!revoked && <section className="panel no-print" aria-labelledby="cert-resend"><h2 id="cert-resend">إعادة إرسال إشعار الشهادة</h2>
      <p className="hint">يصل المتدرب بريد «صدرت شهادتك» مرة أخرى. الحد 3 مرات لكل شهادة في اليوم، وتُسجَّل كل مرة في السجل.</p>
      <ActionForm action={resendCertificateNotice} label="إعادة الإرسال">
        <input type="hidden" name="certificate_id" value={c.id} />
        <label>سبب الإرسال<textarea name="reason" required minLength={3} maxLength={500} defaultValue="طلب المتدرب إعادة إرسال الإشعار" /></label>
      </ActionForm></section>}
    {!revoked && <section className="panel no-print" aria-labelledby="cert-revoke"><h2 id="cert-revoke">إلغاء الشهادة</h2>
      <ActionForm action={revokeCertificate} label="إلغاء الشهادة">
        <input type="hidden" name="offering_id" value={offering.id} /><input type="hidden" name="certificate_id" value={c.id} />
        <label>سبب الإلغاء<textarea name="reason" required minLength={3} maxLength={500} /></label>
        <label><input type="checkbox" name="confirm" required /> أفهم أن الشهادة ستظهر ملغاة لكل من يتحقق منها</label>
      </ActionForm></section>}
  </>;
}
