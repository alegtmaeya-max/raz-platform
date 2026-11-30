'use server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { hasPermission } from '@/lib/access/types';
import { requireStaff } from '@/lib/access/server';
import { ORGANIZATION_TAG } from '@/lib/organization';
import type { ProductResult } from '@/lib/product/types';

const value = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';

export async function saveOrganization(_: ProductResult, form: FormData): Promise<ProductResult> {
  const { db, context } = await requireStaff();
  if (!hasPermission(context, 'settings.manage')) redirect('/access-denied?portal=staff');
  const version = Number(value(form, 'version'));
  const name = value(form, 'name'), tagline = value(form, 'tagline'), email = value(form, 'support_email'), phone = value(form, 'phone');
  const address = value(form, 'address'), hours = value(form, 'working_hours'), reason = value(form, 'reason');
  if (!Number.isSafeInteger(version) || version < 1 || name.length < 2 || name.length > 120 || tagline.length > 160 || email.length > 254
    || !/^[0-9+()\-\s]{0,30}$/.test(phone) || address.length > 300 || hours.length > 300 || reason.length < 3 || reason.length > 500
    || (email && !/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(email))) return { error: 'تحقق من البيانات: الاسم مطلوب، والبريد والهاتف بصيغة صحيحة، وسبب التعديل مطلوب.' };
  const { error } = await db.rpc('organization_save', { new_name: name, new_tagline: tagline, new_email: email, new_phone: phone,
    new_address: address, new_hours: hours, expected_version: version, reason });
  if (error) return { error: error.code === '40001' ? 'عدّل شخص آخر هذه البيانات. حدّث الصفحة وراجعها ثم أعد الحفظ.' : error.code === '42501' ? 'تعذر تأكيد صلاحية الجلسة. أعد تسجيل الدخول.' : 'لم يكتمل الحفظ. تحقق من البيانات وحاول مجددًا.' };
  revalidateTag(ORGANIZATION_TAG, { expire: 0 });
  revalidatePath('/', 'layout');
  return { message: 'حُفظت بيانات الجهة وستظهر في الموقع خلال لحظات.' };
}
