import { redirect } from 'next/navigation';
import { hasPermission } from '@/lib/access/types';
import { requireStaff } from '@/lib/access/server';
import { parseOrganization } from '@/lib/organization-data';
import { saveOrganization } from '@/lib/organization-actions';
import { ActionForm } from '@/components/product/action-form';
import '@/components/product/product.css';

export const metadata = { title: 'بيانات الجهة' };
export const dynamic = 'force-dynamic';

export default async function OrganizationSettings() {
  const { db, context } = await requireStaff();
  if (!hasPermission(context, 'settings.manage')) redirect('/access-denied?portal=staff');
  const { data, error } = await db.rpc('organization_public');
  const org = parseOrganization(data);
  if (error || !org) throw new Error('Organization settings unavailable');
  return <div className="product-shell"><div className="page-heading"><span className="eyebrow">الإعدادات</span><h1>بيانات الجهة</h1>
    <p>الاسم ووسائل التواصل تظهر في ترويسة الموقع وتذييله وصفحة التواصل ورسائل البريد. الحقول الفارغة لا تظهر.</p></div>
    <section className="panel"><ActionForm action={saveOrganization} label="حفظ بيانات الجهة">
      <input type="hidden" name="version" value={org.version}/>
      <label>اسم الجهة<input name="name" required minLength={2} maxLength={120} defaultValue={org.name}/></label>
      <label>العبارة المختصرة (اختياري)<input name="tagline" maxLength={160} defaultValue={org.tagline}/></label>
      <label>بريد الدعم<input name="support_email" type="email" dir="ltr" maxLength={254} defaultValue={org.support_email}/></label>
      <label>رقم الهاتف<input name="phone" type="tel" dir="ltr" maxLength={30} pattern="[0-9+()\-\s]{0,30}" defaultValue={org.phone}/></label>
      <label>العنوان<textarea name="address" rows={2} maxLength={300} defaultValue={org.address}/></label>
      <label>ساعات العمل<textarea name="working_hours" rows={2} maxLength={300} defaultValue={org.working_hours}/></label>
      <label>سبب التعديل (يُحفظ في سجل الإجراءات)<input name="reason" required minLength={3} maxLength={500}/></label>
    </ActionForm></section></div>;
}
