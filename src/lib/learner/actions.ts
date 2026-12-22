'use server';
import { revalidatePath } from 'next/cache';
import { requireLearner } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import type { ConfirmResult } from '@/components/ui/confirm-dialog';

/** Message for a database refusal, in the learner's words. */
function withdrawError(code?: string): string {
  if (code === '23514') return 'لا يمكن الانسحاب من هذه الدفعة الآن: انتهت، أو اكتملت، أو صدرت لك شهادة عنها.';
  if (code === '42501') return 'تعذر تأكيد صلاحية الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.';
  return 'لم يكتمل الانسحاب. حدّث الصفحة وحاول مجددًا.';
}

/** The learner leaves a batch by themselves. The database re-checks everything: the owner, the dates and the certificate. */
export async function withdrawFromOffering(enrollmentId: string): Promise<ConfirmResult> {
  if (!UUID_PATTERN.test(enrollmentId)) return { error: withdrawError() };
  const { db } = await requireLearner();
  const { error } = await db.rpc('learner_withdraw', { target_enrollment: enrollmentId });
  if (error) return { error: withdrawError(error.code) };
  revalidatePath('/my-courses');
  return { ok: true };
}
