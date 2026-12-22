'use server';
// Bulk actions on offerings (package 15هـ-4). The database does the work in one all-or-nothing call (training_bulk_offerings) and checks the
// permission again for every offering; this layer validates the input, checks the session and turns the trainer account into the trainer record.
import { revalidatePath } from 'next/cache';
import { revalidateCatalog } from '@/lib/catalog-revalidate';
import { readAccess } from '@/lib/access/server';
import { hasPermission } from '@/lib/access/types';
import { parseBulkInput, bulkFailureMessage } from './bulk';

export type BulkResult = { ok: true; count: number } | { error: string };

export async function runBulkOfferings(input: { action: unknown; ids: unknown; trainerUserId: unknown; reason: unknown }): Promise<BulkResult> {
  const parsed = parseBulkInput(input);
  if ('error' in parsed) return { error: parsed.error };
  const { action, ids, trainerUserId, reason } = parsed.value;
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' };
  if (access.context.must_change_password) return { error: 'غيّر كلمة المرور المؤقتة أولًا.' };
  if (!hasPermission(access.context, action === 'assign_trainer' ? 'trainers.assign' : 'training.manage')) return { error: 'هذه العملية غير متاحة لصلاحيات حسابك الحالية.' };
  let trainerId: string | null = null;
  if (action === 'assign_trainer') {
    // The dashboard lists trainers by account; the database function wants the trainer record, so look it up among the active trainers.
    const { data, error } = await access.db.rpc('training_workspace');
    if (error || !data || !Array.isArray(data.trainers)) return { error: bulkFailureMessage() };
    const trainer = (data.trainers as Array<{ id: string; user_id: string | null; active: boolean }>).find(t => t.active && t.user_id === trainerUserId);
    if (!trainer) return { error: 'هذا المدرب غير متاح للإسناد. حدّث الصفحة واختر مدربًا نشطًا.' };
    trainerId = trainer.id;
  }
  const { data, error } = await access.db.rpc('training_bulk_offerings', { bulk_action: action, target_offerings: ids, target_trainer: trainerId, bulk_reason: reason || null });
  if (error) return { error: bulkFailureMessage(error.code) };
  const count = Number((data as { count?: number } | null)?.count);
  if (!Number.isSafeInteger(count)) return { error: 'تعذر تأكيد النتيجة. حدّث الصفحة للتحقق.' };
  revalidatePath('/admin', 'layout'); revalidatePath('/trainer', 'layout'); revalidatePath('/courses', 'layout'); revalidatePath('/');
  revalidateCatalog();
  return { ok: true, count };
}
