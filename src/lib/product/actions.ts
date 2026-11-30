'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireLearner, requireStaff } from '@/lib/access/server';
import { UUID_PATTERN, fromMakkahInput } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import { meetingLinkAllowed } from './meeting-links';
import type { ProductResult } from './types';

const value = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';
function failure(code?: string): ProductResult {
  if (code === '40001') return { error: 'تغيرت البيانات أو الشروط. حدّث الصفحة وراجعها قبل المحاولة مجددًا.' };
  if (code === '23505') return { error: 'يوجد تسجيل سابق يحتاج إلى مراجعة. انتقل إلى دوراتي.' };
  if (code === '42501') return { error: 'تعذر تأكيد صلاحية الجلسة. أعد تسجيل الدخول والتحقق من حسابك.' };
  if (code === '55000') return { error: 'خدمة التسجيل موقوفة حاليًا.' };
  if (code === '23514') return { error: 'تعذر تنفيذ الطلب وفق الحالة الحالية. تحقق من السعة والمواعيد والرسوم.' };
  return { error: 'لم يكتمل الطلب. تحقق من البيانات وحاول مجددًا.' };
}
export async function enrollFree(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const offering = value(form, 'offering_id'), terms = value(form, 'terms_id'), policy = value(form, 'policy_id');
  const privacy = value(form, 'privacy_id'), legalTerms = value(form, 'legal_terms_id');
  const name = value(form, 'full_name');
  if (![offering, terms, policy, privacy, legalTerms].every(id => UUID_PATTERN.test(id)) || name.length < 2 || name.length > 160 || form.get('accepted') !== 'on') return failure();
  const { db } = await requireLearner();
  const { data, error } = await db.rpc('registration_enroll_free', { target_offering: offering, expected_terms: terms, expected_policy: policy, full_name: name, accepted: true,
    expected_privacy: privacy, expected_legal_terms: legalTerms });
  if (error || typeof data !== 'string' || !UUID_PATTERN.test(data)) return failure(error?.code);
  revalidatePath('/my-courses');
  redirect(`/my-courses/${offering}`);
}
export async function configureRegistration(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const { db } = await requireStaff('registrations.manage');
  const version = Number(value(form, 'version'));
  const title = value(form, 'title'), body = value(form, 'body'), reason = value(form, 'reason');
  if (!Number.isSafeInteger(version) || version < 1 || title.length < 3 || title.length > 180 || body.length < 20 || body.length > 20000 || reason.length < 3 || reason.length > 500) return failure();
  const { error } = await db.rpc('registration_configure', { title, body, reason, expected_version: version, enabled: form.get('enabled') === 'on' });
  if (error) return /Placeholders remain/i.test(error.message) ? { error: 'لا يمكن تفعيل التسجيل: ما زالت في السياسة أقواس مربعة [ ] لم تُملأ. املأها أو احفظ السياسة دون تفعيل التسجيل.' } : failure(error.code);
  revalidatePath('/admin/operations');
  return { message: 'حُفظت نسخة السياسة وإعداد التسجيل.' };
}
export async function saveMaterial(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const { db } = await requireStaff();
  const offering = value(form,'offering_id'), id = value(form,'material_id'), version = Number(value(form,'version'));
  const title = value(form,'title'), body = value(form,'body'), url = value(form,'url');
  const starts = fromMakkahInput(value(form,'available_from')), endValue = value(form,'available_until'), ends = endValue ? fromMakkahInput(endValue) : null;
  if (!UUID_PATTERN.test(offering) || (id && !UUID_PATTERN.test(id)) || !Number.isSafeInteger(version) || version < 0 || !starts || (endValue && !ends)
    || title.length < 2 || title.length > 180 || body.length > 20000 || url.length > 2000) return failure();
  if (url) { try { const link = new URL(url); if (link.protocol !== 'https:' || link.username || link.password) return failure(); } catch { return failure(); } }
  const { error } = await db.rpc('learning_material_save',{ target_offering:offering,material_id:id||null,title,body,url,published:form.get('published')==='on',available_from:starts,available_until:ends,expected_version:version });
  if (error) return failure(error.code);
  revalidatePath(`/admin/operations/${offering}`);revalidatePath(`/admin/training/offerings/${offering}`);revalidatePath(`/trainer/learning/${offering}`);revalidatePath(`/my-courses/${offering}/learn`);
  return {message:'حُفظت نسخة المادة التعليمية.'};
}
export async function saveMeetingLink(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const { db } = await requireStaff();
  const offering = value(form, 'offering_id'), session = value(form, 'session_id'), link = value(form, 'link');
  if (!UUID_PATTERN.test(offering) || !UUID_PATTERN.test(session) || (link && !meetingLinkAllowed(link))) return { error: 'الرابط غير مقبول. استخدم رابط https من Zoom أو Microsoft Teams أو Google Meet.' };
  const { error } = await db.rpc('session_meeting_save', { target_session: session, link });
  if (error) return failure(error.code);
  revalidatePath(`/admin/training/offerings/${offering}`); revalidatePath(`/trainer/learning/${offering}`); revalidatePath(`/my-courses/${offering}/learn`);
  return { message: link ? 'حُفظ رابط اللقاء.' : 'أُزيل رابط اللقاء.' };
}
function makkahSeconds(input: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(input)) return null;
  const normalized = input.length === 16 ? `${input}:00` : input;
  const time = Date.parse(`${normalized}+03:00`);
  if (!Number.isFinite(time) || new Date(time+10800000).toISOString().slice(0,19)!==normalized) return null;
  return time/1000;
}
export async function saveAttendance(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const {db}=await requireStaff();
  const enrollment=value(form,'enrollment_id'), session=value(form,'session_id'), offering=value(form,'offering_id');
  const version=Number(value(form,'version')),reason=value(form,'reason');
  const starts=form.getAll('interval_start'),ends=form.getAll('interval_end');
  if (![enrollment,session,offering].every(id=>UUID_PATTERN.test(id)) || !Number.isSafeInteger(version) || version<0 || reason.length<3 || reason.length>500 || starts.length!==ends.length || starts.length>1000) return failure();
  const periods=[];
  for(let i=0;i<starts.length;i++) {
    const start=typeof starts[i]==='string'?makkahSeconds(starts[i] as string):null;
    const end=typeof ends[i]==='string'?makkahSeconds(ends[i] as string):null;
    if(start===null||end===null||end<=start) return failure();
    periods.push({start,end});
  }
  if(!periods.length && form.get('absent')!=='on') return {error:'أضف فترات الحضور أو أكد الغياب الكامل.'};
  const {error}=await db.rpc('learning_attendance_save',{target_enrollment:enrollment,target_session:session,periods,expected_version:version,reason});
  if(error)return failure(error.code);
  revalidatePath(`/admin/operations/${offering}`);revalidatePath(`/admin/training/offerings/${offering}`);revalidatePath(`/trainer/learning/${offering}`);revalidatePath(`/my-courses/${offering}/learn`);
  return {message:'حُفظ الحضور مع سجل التعديل.'};
}
