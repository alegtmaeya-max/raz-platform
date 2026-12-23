import { redirect } from 'next/navigation';
import { hasPermission } from '@/lib/access/types';
import { requireStaff } from '@/lib/access/server';
import { parseOrganization } from '@/lib/organization-data';
import { saveBusinessIdentifiers, saveOrganization } from '@/lib/organization-actions';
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
    </ActionForm></section>
    <section className="panel"><h2>البيانات النظامية</h2>
      <p>تظهر في تذييل الموقع. تشترطها أنظمة التجارة الإلكترونية وبوابات الدفع قبل استقبال المدفوعات. اترك غير المتوفر فارغًا.</p>
      <ActionForm action={saveBusinessIdentifiers} label="حفظ البيانات النظامية">
        <input type="hidden" name="version" value={org.version}/>
        <label>رقم السجل التجاري (اختياري)<input name="commercial_register" inputMode="numeric" dir="ltr" maxLength={25} defaultValue={org.commercial_register}/></label>
        <label>الرقم الضريبي (اختياري)<input name="tax_number" inputMode="numeric" dir="ltr" maxLength={25} defaultValue={org.tax_number}/></label>
        <label>رقم ترخيص التدريب (اختياري)<input name="training_license" dir="auto" maxLength={60} defaultValue={org.training_license}/></label>
      </ActionForm></section></div>;
}
