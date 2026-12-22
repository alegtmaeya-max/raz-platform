'use server';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from './validation';
import type { ProductResult } from '@/lib/product/types';
import { MAX_FAQ } from '@/lib/course-page-data';

const text = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';
function failure(code?: string): ProductResult {
  if (code === '40001') return { error: 'تغيّرت بيانات الدورة. حدّث الصفحة ثم أعد المحاولة.' };
  if (code === '42501') return { error: 'هذه العملية غير متاحة لصلاحيات حسابك.' };
  if (code === '22023') return { error: 'تحقق من النصوص: السؤال من 3 إلى 160 حرفًا، والجواب من 3 إلى 1000 حرف.' };
  return { error: 'لم تكتمل العملية. حدّث الصفحة وحاول مجددًا.' };
}

/** Questions and answers typed as pairs of fields; a pair left empty is ignored, a half-filled one is refused. */
export async function saveCourseFaq(_: ProductResult, form: FormData): Promise<ProductResult> {
  const course = text(form, 'course_id'), version = Number(text(form, 'version'));
  if (!UUID_PATTERN.test(course) || !Number.isInteger(version) || version < 0) return failure();
  const items: Array<{ q: string; a: string }> = [];
  for (let i = 0; i < MAX_FAQ; i++) {
    const q = text(form, `q${i}`), a = text(form, `a${i}`);
    if (!q && !a) continue;
    if (!q || !a) return { error: `السؤال ${i + 1}: أكمل السؤال والجواب معًا أو اتركهما فارغين.` };
    items.push({ q, a });
  }
  const { db } = await requireStaff('training.manage');
  const { error } = await db.rpc('course_set_faq', { target_course: course, new_faq: items, expected_version: version });
  if (error) return failure(error.code);
  revalidatePath(`/admin/training/courses/${course}`);
  return { message: items.length ? 'حُفظت الأسئلة الشائعة.' : 'أُزيلت الأسئلة الشائعة.' };
}

export async function saveSessionDescription(_: ProductResult, form: FormData): Promise<ProductResult> {
  const session = text(form, 'session_id'), offering = text(form, 'offering_id'), description = text(form, 'description');
  if (!UUID_PATTERN.test(session) || !UUID_PATTERN.test(offering)) return failure();
  if (description.length > 300) return failure('22023');
  const { db } = await requireStaff('training.manage');
  const { error } = await db.rpc('session_set_description', { target_session: session, new_description: description });
  if (error) return error.code === '22023' ? { error: 'الوصف من 3 إلى 300 حرف، أو اتركه فارغًا لإزالته.' } : failure(error.code);
  revalidatePath(`/admin/training/offerings/${offering}`);
  return { message: description ? 'حُفظ وصف الجلسة.' : 'أُزيل وصف الجلسة.' };
}
