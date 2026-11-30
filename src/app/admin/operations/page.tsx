import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { readTrainingOverview } from '@/lib/training/server';
import { productModulesEnabled } from '@/lib/product/config';
import { configureRegistration } from '@/lib/product/actions';
import { ActionForm } from '@/components/product/action-form';
import '@/components/product/product.css';
export const dynamic = 'force-dynamic';
export default async function Operations() {
  if (!productModulesEnabled()) notFound();
  const { db } = await requireStaff('registrations.manage');
  const [{ data, error }, overview] = await Promise.all([db.rpc('registration_settings_read'), readTrainingOverview()]);
  if (error || !data) throw new Error('Registration settings unavailable');
  const settings = data as { version: number; enabled: boolean; policy: { title: string; body: string } | null };
  return <div className="product-shell"><div className="page-heading"><span className="eyebrow">الإعدادات</span><h1>إعدادات التسجيل</h1><p>النص الذي يوافق عليه المتدرب قبل التسجيل، وتفعيل التسجيل الإلكتروني في الدورات المجانية.</p></div>
    <section className="panel"><h2>سياسة التسجيل</h2><p>أدخل النص المعتمد لدى المركز. تُحفظ موافقة كل متدرب مع نسخة السياسة التي وافق عليها، ولا تتأثر التسجيلات السابقة عند تعديلها. لا يمكن تفعيل التسجيل ما دام في النص أقواس مربعة [ ] لم تُملأ، ولا يظهر التسجيل للمتدربين قبل نشر سياسة الخصوصية والشروط من «النصوص القانونية».</p>
      <ActionForm action={configureRegistration} label="حفظ السياسة وإعداد التسجيل">
        <input type="hidden" name="version" value={settings.version} />
        <label>عنوان السياسة<input name="title" required minLength={3} maxLength={180} defaultValue={settings.policy?.title ?? ''} /></label>
        <label>النص المعتمد<textarea name="body" required minLength={20} maxLength={20000} rows={10} defaultValue={settings.policy?.body ?? ''} /></label>
        <label>سبب التعديل (يُحفظ في سجل الإجراءات)<input name="reason" required minLength={3} maxLength={500} /></label>
        <label className="product-check"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} />تفعيل التسجيل في الدورات المجانية وفق السياسة أعلاه</label>
      </ActionForm>
    </section><section className="panel"><h2>المواعيد القادمة</h2><p className="hint">المتدربون والحضور والواجبات والشهادات لكل موعد تجدها في صفحة الموعد نفسه.</p>{overview.next_offerings.length ? overview.next_offerings.map(o => <p key={o.id}><Link href={`/admin/training/offerings/${o.id}?tab=learners`}>{o.course_title}</Link></p>) : <p>لا توجد مواعيد قادمة.</p>}<Link href="/admin/training/courses">كل الدورات والمواعيد ←</Link></section>
  </div>;
}
