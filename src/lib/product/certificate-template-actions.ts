'use server';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import { parseTemplateForm } from './certificate-template';
import type { ProductResult } from './types';

const text = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';

function failure(error: { code?: string; message?: string } | null): ProductResult {
  if (error?.code === '42501') return { error: 'تحتاج إلى صلاحية الشهادات. سجّل الدخول مجددًا إن انتهت جلستك.' };
  if (error?.message?.includes('Unknown template variable')) return { error: 'في النص متغير غير معروف. استعمل المتغيرات المعروضة أسفل الحقل فقط.' };
  if (error?.message?.includes('Template image unavailable')) return { error: 'إحدى الصور المختارة غير متاحة أو من نوع غير مناسب لموضعها.' };
  if (error?.message?.includes('Course unavailable')) return { error: 'الدورة غير متاحة. حدّث الصفحة وحاول مجددًا.' };
  if (error?.code === '22023') return { error: 'القالب غير صالح. راجع الحقول وحاول مجددًا.' };
  return { error: 'لم يكتمل الحفظ. حاول مجددًا.' };
}

/** Saves one new immutable version of a template, as a draft or as the approved one that new certificates will use. */
export async function saveCertificateTemplate(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return { error: 'وحدة الشهادات غير مفعلة في هذه البيئة.' };
  const course = text(form, 'course'), reason = text(form, 'reason'), operation = text(form, 'operation');
  if (course && !UUID_PATTERN.test(course)) return { error: 'الدورة غير صالحة.' };
  if (operation !== 'draft' && operation !== 'approve') return { error: 'اختر «حفظ كمسودة» أو «اعتماد القالب».' };
  if (reason.length < 3 || reason.length > 500) return { error: 'اكتب سبب التعديل من 3 إلى 500 حرف.' };
  const parsed = parseTemplateForm(form);
  if ('error' in parsed) return { error: parsed.error };
  const { db } = await requireStaff('certificates.issue');
  const { data, error } = await db.rpc('certificate_template_save', { target_course: course || null, content: parsed.value, approve: operation === 'approve', reason });
  if (error || !data || typeof data.version !== 'number') return failure(error);
  revalidatePath('/admin/certificates/templates');
  return { message: operation === 'approve'
    ? `اعتُمدت النسخة ${data.version.toLocaleString('ar-SA')}. تُستعمل للشهادات التي تصدر من الآن، ولا تتغير الشهادات الصادرة.`
    : `حُفظت النسخة ${data.version.toLocaleString('ar-SA')} كمسودة ولن تُستعمل في الإصدار حتى تُعتمد.` };
}
