import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { formatMakkahDate } from '@/lib/catalog-data';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from '@/lib/product/config';
import { issueAllCertificates } from '@/lib/product/certificate-actions';
import { isOfferingInfo } from '@/lib/product/certificate-admin';
import { CertificatesAdmin } from '@/components/product/certificates-admin';
import { ActionForm } from '@/components/product/action-form';
import { CertificateHelp } from '@/components/product/certificate-admin-parts';
import { RULE_SCOPE_LABEL, describeRule } from '@/lib/product/certificate-rules';
import '@/components/users/user-admin.css';
export const metadata = { title: 'شهادات الدفعة' };
export const dynamic = 'force-dynamic';

export default async function CertificateOfferingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!productModulesEnabled() || !UUID_PATTERN.test(id)) notFound();
  const { db } = await requireStaff('certificates.issue');
  const { data, error } = await db.rpc('certificate_offering_info', { target: id });
  if (error?.code === '22023') notFound();
  if (error || !isOfferingInfo(data)) throw new Error('Offering could not be loaded');
  return <>
    <div className="page-heading"><span className="eyebrow">الشهادات</span><h1>{data.course_title}</h1>
      <p>من {formatMakkahDate(data.starts_at)} إلى {formatMakkahDate(data.ends_at)}</p></div>
    <div className="actions"><Link className="button secondary" href="/admin/certificates/offerings">كل الدفعات</Link>
      <Link className="button secondary" href={`/admin/certificates?offering=${id}`}>شهادات هذه الدفعة</Link>
      <a className="button secondary" href={`/admin/certificates/export?offering=${id}`}>تصدير السجل CSV</a></div>
    <CertificateHelp />
    {data.rule && <p className="panel" role="status"><strong>{RULE_SCOPE_LABEL[data.rule.scope]}</strong>: {describeRule(data.rule)}. <Link href="/admin/certificates/rules">تعديل القواعد</Link></p>}
    {data.ended ? <section className="panel" aria-labelledby="bulk-heading">
      <h2 id="bulk-heading">إصدار لكل المؤهلين</h2>
      <p className="hint">يصدر شهادة لكل متدرب مستوفٍ لا شهادة له بعد. من لا يستوفي الشروط يُترك، ومن لديه شهادة سارية لا تتكرر له. تُسجَّل كل شهادة على حدة في سجل الإجراءات.</p>
      <ActionForm action={issueAllCertificates} label="إصدار الشهادات للمؤهلين">
        <input type="hidden" name="offering_id" value={id} />
        <label>سبب الإصدار<textarea name="reason" required minLength={3} maxLength={500} defaultValue="روجعت متطلبات الإتمام المحفوظة للدفعة" /></label>
        <label><input type="checkbox" name="confirm" required /> راجعت قائمة المؤهلين أدناه</label>
      </ActionForm>
    </section> : <p className="panel">الدفعة لم تنتهِ بعد، فلا يمكن إصدار الشهادات الآن.</p>}
    {(data.issued ?? 0) > 0 && <section className="panel" aria-labelledby="print-heading">
      <h2 id="print-heading">ملف طباعة للشهادات الصادرة</h2>
      <p className="hint">ملف PDF واحد لكل 50 شهادة، صفحة لكل شهادة، جاهز للطباعة. الشهادات الملغاة لا تدخل فيه. يُسجَّل كل تنزيل في سجل الإجراءات.</p>
      <ul className="print-files">{Array.from({ length: Math.min(200, Math.ceil((data.issued ?? 0) / 50)) }, (_, i) => <li key={i}>
        <a className="button secondary" href={`/admin/certificates/pdf?offering=${id}&part=${i + 1}`}>{`الجزء ${(i + 1).toLocaleString('ar-SA')}`}</a></li>)}</ul>
    </section>}
    <CertificatesAdmin offering={id} />
  </>;
}
