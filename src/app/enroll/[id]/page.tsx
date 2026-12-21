import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireLearner } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { formatMakkahDate } from '@/lib/catalog-data';
import { productModulesEnabled } from '@/lib/product/config';
import { enrollFree } from '@/lib/product/actions';
import { readOfferingViewer } from '@/lib/training/viewer';
import type { RegistrationContext } from '@/lib/product/types';
import { ActionForm } from '@/components/product/action-form';
import { LegalText } from '@/components/legal/legal-text';
import '@/components/product/product.css';
import { westernDigits } from '@/lib/format/locale';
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
  const { terms } = context;
  const legal = context.legal;
  const legalReady = Boolean(legal?.privacy && legal?.terms);
  const viewer = await readOfferingViewer(id);
  const ready = !viewer.trainer && !context.enrollment && context.enabled && context.policy && legalReady && terms.price_halalas === 0 && context.open && context.remaining > 0;
  const steps = [['الموعد', 'done'], ['الحساب', 'done'], ['التأكيد', context.enrollment ? 'done' : 'current'], ['تم', context.enrollment ? 'current' : 'todo']] as const;
  return <main id="main" tabIndex={-1} className="container section product-shell enroll-shell">
    <Link href="/courses">← الدورات</Link>
    <h1 className="enroll-title">التسجيل في الدورة</h1>
    <ol className="steps" aria-label="خطوات التسجيل">{steps.map(([label, state], i) => <li key={label} data-state={state} aria-current={state === 'current' ? 'step' : undefined}><b aria-hidden="true">{state === 'done' ? '✓' : new Intl.NumberFormat('ar-SA-u-nu-latn').format(i + 1)}</b>{label}</li>)}</ol>
    <section className="panel enroll-summary" aria-labelledby="enroll-course">
      <span className="hint">{context.enrollment ? 'أنت مسجّل في' : 'ستسجّل في'}</span>
      <h2 id="enroll-course">{terms.course_title}</h2>
      <dl className="enroll-facts">
        <div><dt>البداية</dt><dd>{formatMakkahDate(terms.starts_at, true)}</dd></div>
        <div><dt>النهاية</dt><dd>{formatMakkahDate(terms.ends_at, true)}</dd></div>
        <div><dt>الرسوم</dt><dd>{terms.price_halalas === 0 ? 'مجانية' : 'مدفوعة'}</dd></div>
        <div><dt>للحصول على الشهادة</dt><dd>حضور {terms.attendance_threshold_bps / 100}% على الأقل{terms.completion_requirements ? ` — ${westernDigits(terms.completion_requirements)}` : ''}</dd></div>
      </dl>
    </section>
    {viewer.trainer ? <section className="panel enroll-done" role="status"><h2>أنت مدرب هذه الدفعة ولا يمكنك التسجيل فيها كمتدرب.</h2><p>تجد الدفعة وجلساتها في مساحة المدرب.</p><Link className="button large" href={`/trainer/offerings/${id}`}>افتح مساحة المدرب</Link></section>
      : context.enrollment ? <section className="panel enroll-done" role="status"><h2>يوجد تسجيل سابق لهذه الدفعة.</h2><p>تجد الدورة وجلساتها في صفحة «دوراتي».</p><Link className="button large" href="/my-courses">عرض دوراتي</Link></section>
      : !context.enabled || !context.policy ? <p className="booking-note" role="status">التسجيل الإلكتروني غير متاح حاليًا. تواصل مع المركز.</p>
      : terms.price_halalas !== 0 ? <p className="booking-note" role="status">التسجيل الإلكتروني في الدورات المدفوعة يُفعّل قريبًا. تواصل مع المركز للتسجيل.</p>
      : !legalReady ? <p className="booking-note" role="status">التسجيل الإلكتروني غير متاح حاليًا حتى تُعتمد سياسة الخصوصية والشروط والأحكام. تواصل مع المركز.</p>
      : !context.open || context.remaining < 1 ? <p className="booking-note" role="status">التسجيل مغلق أو اكتملت المقاعد لهذا الموعد.</p>
      : ready && <section className="panel" aria-labelledby="confirm-title">
        <h2 id="confirm-title" className="enroll-confirm-title">أكّد بياناتك</h2>
        <p className="hint">المقاعد المتاحة الآن: {new Intl.NumberFormat('ar-SA-u-nu-latn').format(context.remaining)}</p>
        <ActionForm action={enrollFree} label="تأكيد التسجيل المجاني">
          <input type="hidden" name="offering_id" value={id} /><input type="hidden" name="terms_id" value={context.terms_id} /><input type="hidden" name="policy_id" value={context.policy!.id} /><input type="hidden" name="privacy_id" value={legal.privacy!.id} /><input type="hidden" name="legal_terms_id" value={legal.terms!.id} />
          <label>اسم المتدرب كما سيظهر في الشهادة<input name="full_name" autoComplete="name" required minLength={2} maxLength={160} defaultValue={context.full_name} /></label>
          <details className="enroll-policy"><summary>{context.policy!.title}</summary><div className="legal-text"><LegalText body={context.policy!.body} /></div></details>
          <label className="product-check"><input type="checkbox" name="accepted" required />قرأت سياسة التسجيل ومتطلبات هذه الدفعة وأوافق عليها، وأوافق على <Link href="/terms" target="_blank">الشروط والأحكام</Link> (الإصدار {new Intl.NumberFormat('ar-SA-u-nu-latn').format(legal.terms!.version)}) و<Link href="/privacy" target="_blank">سياسة الخصوصية</Link> (الإصدار {new Intl.NumberFormat('ar-SA-u-nu-latn').format(legal.privacy!.version)}).</label>
        </ActionForm>
      </section>}
  </main>;
}
