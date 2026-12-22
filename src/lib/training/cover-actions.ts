'use server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import { checkCoverFile, COVER_MAX_BYTES } from '@/lib/course-covers';
import { UUID_PATTERN } from './validation';
import type { ProductResult } from '@/lib/product/types';

const BUCKET = 'course-covers';
const text = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';
function failure(code?: string): ProductResult {
  if (code === '40001') return { error: 'تغيّرت بيانات الدورة. حدّث الصفحة ثم أعد المحاولة.' };
  if (code === '42501') return { error: 'هذه العملية غير متاحة لصلاحيات حسابك.' };
  return { error: 'لم تكتمل العملية. حدّث الصفحة وحاول مجددًا.' };
}
const refresh = (course: string) => { revalidatePath(`/admin/training/courses/${course}`); revalidatePath('/courses'); revalidatePath('/'); revalidateTag('catalog', { expire: 0 }); };

/**
 * Upload a cover from the course page. The type is read from the file's own bytes, the size is capped before the file is read, and the
 * name is generated here; the database re-checks that the object exists with an allowed type and size before it becomes the cover.
 */
export async function uploadCourseCover(_: ProductResult, form: FormData): Promise<ProductResult> {
  const course = text(form, 'course_id'), version = Number(text(form, 'version'));
  const file = form.get('cover');
  if (!UUID_PATTERN.test(course) || !Number.isInteger(version) || version < 0) return failure();
  if (!(file instanceof File) || file.size === 0) return { error: 'اختر صورة أولًا.' };
  if (file.size > COVER_MAX_BYTES) return { error: 'حجم الصورة أكبر من 2 ميغابايت. اختر صورة أصغر.' };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkCoverFile(bytes);
  if (!checked.ok) return { error: checked.error };
  const { db } = await requireStaff('training.manage');
  const path = `${course}/${crypto.randomUUID()}.${checked.extension}`;
  const uploaded = await db.storage.from(BUCKET).upload(path, bytes, { contentType: checked.mime, upsert: false });
  if (uploaded.error) return { error: 'تعذر رفع الصورة. حاول مجددًا.' };
  const { data, error } = await db.rpc('course_set_cover', { target_course: course, new_path: path, expected_version: version });
  if (error) { await db.storage.from(BUCKET).remove([path]); return failure(error.code); }
  // The replaced picture is no longer referenced anywhere; removing it is cleanup, so a failure here does not fail the upload.
  const old = (data as { old_path?: string | null } | null)?.old_path;
  if (old) await db.storage.from(BUCKET).remove([old]).catch(() => undefined);
  refresh(course);
  return { message: 'حُفظت صورة الغلاف.' };
}

export async function removeCourseCover(_: ProductResult, form: FormData): Promise<ProductResult> {
  const course = text(form, 'course_id'), version = Number(text(form, 'version'));
  if (!UUID_PATTERN.test(course) || !Number.isInteger(version) || version < 0) return failure();
  const { db } = await requireStaff('training.manage');
  const { data, error } = await db.rpc('course_set_cover', { target_course: course, new_path: null, expected_version: version });
  if (error) return failure(error.code);
  const old = (data as { old_path?: string | null } | null)?.old_path;
  if (old) await db.storage.from(BUCKET).remove([old]).catch(() => undefined);
  refresh(course);
  return { message: 'أُزيلت صورة الغلاف وستظهر الصورة الافتراضية للتصنيف.' };
}
