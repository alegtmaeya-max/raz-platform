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
  const { db } = await requireStaff('training_admin');
  const [{ data, error }, overview] = await Promise.all([db.rpc('registration_settings_read'), readTrainingOverview()]);
  if (error || !data) throw new Error('Registration settings unavailable');
  const settings = data as { version: number; enabled: boolean; policy: { title: string; body: string } | null };
  return <div className="product-shell"><h1>التسجيل وتشغيل الدفعات</h1>
    <section className="panel"><h2>سياسة التسجيل</h2><p>أدخل النص المعتمد لدى المركز. تحفظ الموافقة مع نسخة السياسة لكل تسجيل، ولا تتغير موافقات التسجيلات السابقة عند نشر نسخة جديدة.</p>
      <ActionForm action={configureRegistration} label="حفظ السياسة وإعداد التسجيل">
        <input type="hidden" name="version" value={settings.version} />
        <label>عنوان السياسة<input name="title" required minLength={3} maxLength={180} defaultValue={settings.policy?.title ?? ''} /></label>
        <label>النص المعتمد<textarea name="body" required minLength={20} maxLength={20000} rows={10} defaultValue={settings.policy?.body ?? ''} /></label>
        <label>سبب التحديث<input name="reason" required minLength={3} maxLength={500} /></label>
        <label className="product-check"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} />تفعيل التسجيل في الدورات المجانية وفق السياسة أعلاه</label>
      </ActionForm>
    </section><section className="panel"><h2>الدفعات القادمة</h2>{overview.next_offerings.length ? overview.next_offerings.map(o => <p key={o.id}><Link href={`/admin/operations/${o.id}`}>{o.course_title} — المسجلون والمواد والحضور</Link></p>) : <p>لا توجد دفعات قادمة.</p>}<Link href="/admin/training">إدارة جميع الدورات والدفعات</Link></section>
  </div>;
}
