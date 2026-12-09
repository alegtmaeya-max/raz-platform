'use server';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { fromMakkahInput } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import type { ProductResult } from './types';

const text = (form: FormData, key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';
function refresh(offering: string) {
  for (const path of [`/trainer/offerings/${offering}`, `/trainer/learning/${offering}`, `/admin/training/offerings/${offering}`, '/admin', '/trainer']) revalidatePath(path);
}
/** The reason the database gave, in words a trainer can act on. The decision (window, assignment, state) is the database's. */
function failure(error: { code?: string; message?: string }): ProductResult {
  const message = error.message ?? '';
  if (error.code === '42501') return { error: 'هذا الإجراء متاح للمدرب المسند إلى هذه الدفعة فقط.' };
  if (message.includes('cannot start yet')) return { error: 'لم يحن وقت البدء بعد. يتاح الزر قبل موعد الجلسة بـ ١٥ دقيقة.' };
  if (message.includes('time has passed')) return { error: 'انتهى وقت الجلسة، فلا يمكن بدؤها الآن. تواصل مع الإدارة لتسجيل التقديم.' };
  if (message.includes('already started')) return { error: 'بدأت هذه الجلسة بالفعل.' };
  if (message.includes('already ended')) return { error: 'انتهت هذه الجلسة بالفعل. تصحيح السجل من الإدارة فقط.' };
  if (message.includes('not started')) return { error: 'لم تُبدأ هذه الجلسة بعد.' };
  if (message.includes('needs confirmation')) return { error: 'أكّد إنهاء الجلسة قبل موعدها لإتمام الإنهاء.' };
  if (error.code === '22023' && message.includes('times')) return { error: 'راجع وقتي البدء والإنهاء: لا يصح أن يكونا في المستقبل ولا أن يسبق الإنهاء البدء.' };
  if (error.code === '22023' && message.includes('trainer')) return { error: 'اختر مدربًا مسندًا إلى هذه الدفعة.' };
  if (error.code === '22023') return { error: 'الجلسة غير متاحة أو بياناتها غير صالحة.' };
  return { error: 'تعذر تنفيذ الطلب. حدّث الصفحة وحاول مجددًا.' };
}
function ids(form: FormData) {
  const session = text(form, 'session_id'), offering = text(form, 'offering_id');
  return UUID_PATTERN.test(session) && UUID_PATTERN.test(offering) ? { session, offering } : null;
}

export async function startSession(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return { error: 'هذه الميزة غير مفعّلة.' };
  const { db } = await requireStaff('trainer.portal');
  const target = ids(form);
  if (!target) return { error: 'تعذر تحديد الجلسة.' };
  const { error } = await db.rpc('session_start', { target_session: target.session });
  if (error) return failure(error);
  refresh(target.offering);
  return { message: 'بدأت الجلسة. سُجّل وقت البدء من خادم المنصة.' };
}
export async function endSession(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return { error: 'هذه الميزة غير مفعّلة.' };
  const { db } = await requireStaff('trainer.portal');
  const target = ids(form), note = text(form, 'note');
  if (!target) return { error: 'تعذر تحديد الجلسة.' };
  if (note.length > 300) return { error: 'ملاحظة الإنهاء المبكر أقصاها ٣٠٠ حرف.' };
  const { data, error } = await db.rpc('session_end', { target_session: target.session, confirm_early: form.get('confirm_early') === 'on', note: note || null });
  if (error) return failure(error);
  refresh(target.offering);
  return { message: data?.ended_early ? 'انتهت الجلسة قبل موعدها وسُجّل ذلك. يُحتسب الحضور حتى وقت الإنهاء الفعلي.' : 'انتهت الجلسة وسُجّل وقت الإنهاء.' };
}
export async function correctDelivery(_: ProductResult, form: FormData): Promise<ProductResult> {
  if (!productModulesEnabled()) return { error: 'هذه الميزة غير مفعّلة.' };
  const { db } = await requireStaff('learning.manage');
  const target = ids(form), reason = text(form, 'reason'), note = text(form, 'note'), trainer = text(form, 'trainer_id');
  if (!target) return { error: 'تعذر تحديد الجلسة.' };
  if (reason.length < 3 || reason.length > 500) return { error: 'اكتب سبب التصحيح (٣ أحرف على الأقل).' };
  const started = fromMakkahInput(text(form, 'started_at')), endedRaw = text(form, 'ended_at'), ended = endedRaw ? fromMakkahInput(endedRaw) : null;
  if (!started || (endedRaw && !ended)) return { error: 'راجع وقتي البدء والإنهاء.' };
  if (trainer && !UUID_PATTERN.test(trainer)) return { error: 'المدرب غير صالح.' };
  const { error } = await db.rpc('session_delivery_correct', { target_session: target.session, new_started: started, new_ended: ended, trainer: trainer || null, note: note || null, reason });
  if (error) return failure(error);
  refresh(target.offering);
  return { message: 'حُفظ التصحيح كنسخة جديدة مع السبب في السجل.' };
}
