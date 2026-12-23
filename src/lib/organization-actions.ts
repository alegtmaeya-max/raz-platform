'use server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { hasPermission } from '@/lib/access/types';
import { requireStaff } from '@/lib/access/server';
import { ORGANIZATION_TAG } from '@/lib/organization';
import { normalizeDigits } from '@/lib/training/validation';
import type { ProductResult } from '@/lib/product/types';

const value = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';

export async function saveOrganization(_: ProductResult, form: FormData): Promise<ProductResult> {
  const { db, context } = await requireStaff();
  if (!hasPermission(context, 'settings.manage')) redirect('/access-denied?portal=staff');
  const version = Number(value(form, 'version'));
  const name = value(form, 'name'), tagline = value(form, 'tagline'), email = value(form, 'support_email'), phone = value(form, 'phone');
  const address = value(form, 'address'), hours = value(form, 'working_hours');
  if (!Number.isSafeInteger(version) || version < 1 || name.length < 2 || name.length > 120 || tagline.length > 160 || email.length > 254
    || !/^[0-9+()\-\s]{0,30}$/.test(phone) || address.length > 300 || hours.length > 300
    || (email && !/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(email))) return { error: 'تحقق من البيانات: الاسم مطلوب، والبريد والهاتف بصيغة صحيحة.' };
  const { error } = await db.rpc('organization_save', { new_name: name, new_tagline: tagline, new_email: email, new_phone: phone,
    new_address: address, new_hours: hours, expected_version: version });
  if (error) return { error: error.code === '40001' ? 'عدّل شخص آخر هذه البيانات. حدّث الصفحة وراجعها ثم أعد الحفظ.' : error.code === '42501' ? 'تعذر تأكيد صلاحية الجلسة. أعد تسجيل الدخول.' : 'لم يكتمل الحفظ. تحقق من البيانات وحاول مجددًا.' };
  revalidateTag(ORGANIZATION_TAG, { expire: 0 });
  revalidatePath('/', 'layout');
  return { message: 'حُفظت بيانات الجهة وستظهر في الموقع خلال لحظات.' };
}

export async function saveBusinessIdentifiers(_: ProductResult, form: FormData): Promise<ProductResult> {
  const { db, context } = await requireStaff();
  if (!hasPermission(context, 'settings.manage')) redirect('/access-denied?portal=staff');
  const version = Number(value(form, 'version'));
  // Arabic-Indic digits and the spaces people paste with numbers are accepted; only 0-9 is stored.
  const digits = (key: string) => normalizeDigits(value(form, key)).replace(/[\s-]/g, '');
  const register = digits('commercial_register'), tax = digits('tax_number'), license = value(form, 'training_license');
  if (!Number.isSafeInteger(version) || version < 1 || !/^[0-9]{0,20}$/.test(register) || !/^[0-9]{0,20}$/.test(tax) || license.length > 60)
    return { error: 'تحقق من الأرقام: السجل التجاري والرقم الضريبي أرقام فقط حتى 20 خانة، ورقم الترخيص حتى 60 حرفًا.' };
  const { error } = await db.rpc('organization_business_save', { new_commercial_register: register, new_tax_number: tax,
    new_training_license: license, expected_version: version });
  if (error) return { error: error.code === '40001' ? 'عدّل شخص آخر هذه البيانات. حدّث الصفحة وراجعها ثم أعد الحفظ.' : error.code === '42501' ? 'تعذر تأكيد صلاحية الجلسة. أعد تسجيل الدخول.' : 'لم يكتمل الحفظ. تحقق من البيانات وحاول مجددًا.' };
  revalidateTag(ORGANIZATION_TAG, { expire: 0 });
  revalidatePath('/', 'layout');
  return { message: 'حُفظت البيانات النظامية وستظهر في تذييل الموقع.' };
}
