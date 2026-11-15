import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireLearner } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { formatMakkahDate } from '@/lib/catalog-data';
import { productModulesEnabled } from '@/lib/product/config';
import { enrollFree } from '@/lib/product/actions';
import type { RegistrationContext } from '@/lib/product/types';
import { ActionForm } from '@/components/product/action-form';
import '@/components/product/product.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مراجعة التسجيل' };
export default async function Enroll({ params }: { params: Promise<{ id: string }> }) {
  if (!productModulesEnabled()) notFound();
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) notFound();
  const { db } = await requireLearner(`/enroll/${id}`);
  const { data, error } = await db.rpc('registration_context', { target_offering: id });
  if (error) throw new Error('Registration could not be loaded');
  if (!data) notFound();
  const context = data as RegistrationContext;
  return <main id="main" tabIndex={-1} className="container section product-shell">
    <Link href="/courses">العودة إلى الدورات</Link><h1>مراجعة التسجيل</h1>
    <section className="panel"><h2>{context.terms.course_title}</h2>
      <p>{formatMakkahDate(context.terms.starts_at, true)} — {formatMakkahDate(context.terms.ends_at, true)}</p>
      <p>متطلبات الإتمام: {context.terms.completion_requirements}</p>
      <p>الحد الأدنى للحضور: {context.terms.attendance_threshold_bps / 100}%</p>
      {context.enrollment ? <><p>يوجد تسجيل سابق لهذه الدفعة.</p><Link className="button" href="/my-courses">عرض دوراتي</Link></>
        : !context.enabled || !context.policy ? <p role="status">التسجيل الإلكتروني غير متاح حاليًا.</p>
        : context.terms.price_halalas !== 0 ? <p role="status">التسجيل المدفوع غير متاح حاليًا.</p>
        : !context.open || context.remaining < 1 ? <p role="status">التسجيل مغلق أو اكتملت المقاعد.</p>
        : <><p>الرسوم: مجانًا. المقاعد المتاحة حاليًا: {context.remaining}.</p>
          <section aria-labelledby="policy-title"><h3 id="policy-title">{context.policy.title}</h3><p className="product-text">{context.policy.body}</p></section>
          <ActionForm action={enrollFree} label="تأكيد التسجيل المجاني">
            <input type="hidden" name="offering_id" value={id} /><input type="hidden" name="terms_id" value={context.terms_id} /><input type="hidden" name="policy_id" value={context.policy.id} />
            <label>اسم المتدرب<input name="full_name" autoComplete="name" required minLength={2} maxLength={160} defaultValue={context.full_name} /></label>
            <label className="product-check"><input type="checkbox" name="accepted" required />قرأت سياسة التسجيل ومتطلبات هذه الدفعة وأوافق عليها.</label>
          </ActionForm></>}
    </section>
  </main>;
}
