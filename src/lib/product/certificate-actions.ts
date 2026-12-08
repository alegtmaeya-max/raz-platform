'use server';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import { isBulkIssueResult } from './certificate-admin';
import type { ProductResult } from './types';

const value = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';
function failure(code?: string): ProductResult {
  if (code === '23514') return { error: 'لم تكتمل متطلبات الإتمام المحفوظة لهذا المتدرب بعد، أو أن الدفعة لم تنتهِ.' };
  if (code === '42501') return { error: 'تحتاج إلى صلاحية إدارة التدريب. سجّل الدخول مجددًا إن انتهت جلستك.' };
  if (code === '22023') return { error: 'السجل غير متاح. حدّث الصفحة وحاول مجددًا.' };
  if (code === '55000') return { error: 'وحدة الشهادات غير مفعلة في هذه البيئة.' };
  return { error: 'لم يكتمل الطلب. تحقق من البيانات وحاول مجددًا.' };
}
const validReason = (reason: string) => reason.length >= 3 && reason.length <= 500;

export async function issueCertificate(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const offering = value(form, 'offering_id'), enrollment = value(form, 'enrollment_id'), reason = value(form, 'reason');
  if (!UUID_PATTERN.test(offering) || !UUID_PATTERN.test(enrollment) || !validReason(reason)) return { error: 'اكتب سببًا واضحًا للإصدار من 3 إلى 500 حرف.' };
  const { db } = await requireStaff('certificates.issue');
  const { data, error } = await db.rpc('certificate_issue', { target_enrollment: enrollment, reason });
  if (error || !data || typeof data.verification_code !== 'string') return failure(error?.code);
  revalidatePath(`/admin/operations/${offering}`);revalidatePath(`/admin/training/offerings/${offering}`); revalidatePath('/my-courses/certificates'); revalidatePath('/admin/certificates', 'layout');
  return { message: data.replayed ? 'الشهادة صادرة مسبقًا لهذا التسجيل.' : 'صدرت الشهادة وسُجلت في سجل التدقيق.' };
}

export async function revokeCertificate(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const offering = value(form, 'offering_id'), certificate = value(form, 'certificate_id'), reason = value(form, 'reason');
  if (!UUID_PATTERN.test(offering) || !UUID_PATTERN.test(certificate) || !validReason(reason)) return { error: 'اكتب سبب الإلغاء من 3 إلى 500 حرف.' };
  if (form.get('confirm') !== 'on') return { error: 'أكد أن الإلغاء سيظهر في صفحة التحقق العامة.' };
  const { db } = await requireStaff('certificates.issue');
  const { error } = await db.rpc('certificate_revoke', { target_certificate: certificate, reason });
  if (error) return failure(error.code);
  revalidatePath(`/admin/operations/${offering}`);revalidatePath(`/admin/training/offerings/${offering}`); revalidatePath('/my-courses/certificates'); revalidatePath('/admin/certificates', 'layout');
  return { message: 'أُلغيت الشهادة. يبقى سجلها ظاهرًا كملغاة عند التحقق.' };
}

/** Issues a certificate to every eligible learner of the offering who has none; each one is checked and audited on its own in the database. */
export async function issueAllCertificates(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const offering = value(form, 'offering_id'), reason = value(form, 'reason');
  if (!UUID_PATTERN.test(offering) || !validReason(reason)) return { error: 'اكتب سببًا واضحًا للإصدار من 3 إلى 500 حرف.' };
  if (form.get('confirm') !== 'on') return { error: 'أكد أنك راجعت قائمة المؤهلين قبل الإصدار الجماعي.' };
  const { db } = await requireStaff('certificates.issue');
  const { data, error } = await db.rpc('certificate_issue_all', { target_offering: offering, reason });
  if (error || !isBulkIssueResult(data)) return failure(error?.code);
  revalidatePath(`/admin/operations/${offering}`); revalidatePath(`/admin/training/offerings/${offering}`);
  revalidatePath('/my-courses/certificates'); revalidatePath('/admin/certificates', 'layout');
  const parts = [data.issued ? `صدرت ${data.issued.toLocaleString('ar-SA')} شهادة.` : 'لا يوجد مؤهلون بلا شهادة في هذه الدفعة.'];
  if (data.skipped_self) parts.push('تُركت شهادتك أنت: لا يصدر الموظف شهادة لنفسه.');
  if (data.failed) parts.push(`تعذّر إصدار ${data.failed.toLocaleString('ar-SA')} شهادة؛ افتح الجدول وأصدرها فرديًا.`);
  if (data.more) parts.push('بقي مؤهلون آخرون؛ كرّر الإصدار الجماعي.');
  return { message: parts.join(' ') };
}

/** Queues the «صدرت شهادتك» notice again. The database limits it to 3 a day per certificate and records every send. */
export async function resendCertificateNotice(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return failure('55000');
  const certificate = value(form, 'certificate_id'), reason = value(form, 'reason');
  if (!UUID_PATTERN.test(certificate) || !validReason(reason)) return { error: 'اكتب سببًا واضحًا من 3 إلى 500 حرف.' };
  const { db } = await requireStaff('certificates.issue');
  const { data, error } = await db.rpc('certificate_resend', { target_certificate: certificate, reason });
  if (error?.code === 'PT429') return { error: 'أُعيد الإرسال 3 مرات لهذه الشهادة اليوم. حاول غدًا.' };
  if (error?.code === '23514') return { error: 'الشهادة ملغاة، فلا يُرسل إشعار بها.' };
  if (error || !data) return failure(error?.code);
  revalidatePath(`/admin/certificates/${certificate}`);
  return { message: 'أُضيف الإشعار إلى قائمة الإرسال وسُجّل في سجل الشهادة.' };
}
