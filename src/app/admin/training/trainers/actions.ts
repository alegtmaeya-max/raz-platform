'use server';
import { revalidatePath } from 'next/cache';
import { revalidateCatalog } from '@/lib/catalog-revalidate';
import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { parseReviewForm, profileErrorMessage } from '@/lib/profile/input';

export type ReviewResult = { error?: string; message?: string };

/** Approve a trainer's pending profile revision, or return it with a reason. The database checks the permission again and settles races between reviewers. */
export async function reviewTrainerProfile(_: ReviewResult, form: FormData): Promise<ReviewResult> {
  const input = parseReviewForm(form);
  if ('error' in input) return { error: input.error };
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' };
  if (access.context.must_change_password) return { error: 'غيّر كلمة المرور المؤقتة أولًا.' };
  if (staffAccessDecision(access.context, 'training.manage') !== 'allow') return { error: 'هذه العملية غير متاحة لصلاحيات حسابك الحالية.' };
  const { error } = await access.db.rpc('trainer_profile_review', { revision_id: input.value.id, approve: input.value.approve, reason: input.value.reason });
  if (error) {
    if (error.message.includes('Revision already decided')) revalidatePath('/admin/training/trainers');
    return { error: profileErrorMessage(error) };
  }
  revalidatePath('/admin/training/trainers');
  revalidatePath('/admin');
  revalidatePath('/account');
  revalidatePath('/courses', 'layout');
  revalidateCatalog();
  return { message: input.value.approve ? 'اعتُمد الملف وظهر للمتدربين.' : 'أُعيد الطلب للمدرب مع السبب.' };
}
