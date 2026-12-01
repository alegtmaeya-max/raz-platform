'use server';
import { revalidatePath } from 'next/cache';
import { readAccess } from '@/lib/access/server';
import { staffAccessDecision } from '@/lib/access/types';
import { callAdminUsers } from '@/lib/admin-users/edge';
import { parseCreateForm, parseEmailForm, parseNameForm, parseStatusForm, parseTrainerProfileForm, parseUserId } from '@/lib/admin-users/input';

/** `password` is returned once, to the administrator who asked, and is never stored or logged. */
export type UserActionResult = { error?: string; message?: string; password?: string; email?: string; userId?: string };

async function manager() {
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' } as const;
  if (access.context.must_change_password) return { error: 'غيّر كلمة المرور المؤقتة أولًا.' } as const;
  if (staffAccessDecision(access.context, 'users.manage', true) !== 'allow') return { error: 'هذه العملية غير متاحة لصلاحيات حسابك الحالية.' } as const;
  return { db: access.db } as const;
}
const refresh = () => { revalidatePath('/admin/users', 'layout'); revalidatePath('/admin/audit'); };

export async function createUser(_: UserActionResult, form: FormData): Promise<UserActionResult> {
  const input = parseCreateForm(form);
  if ('error' in input) return { error: input.error };
  const who = await manager();
  if ('error' in who) return { error: who.error };
  const result = await callAdminUsers(who.db, { action: 'create', ...input.value });
  if (!result.ok) return { error: result.error, userId: result.userId };
  refresh();
  return { message: 'أُنشئ الحساب. انسخ كلمة المرور المؤقتة الآن؛ لن تظهر مرة أخرى.', password: String(result.data.temporary_password), email: String(result.data.email), userId: String(result.data.user_id) };
}

export async function resetPassword(_: UserActionResult, form: FormData): Promise<UserActionResult> {
  const userId = parseUserId(form);
  if (!userId || form.get('confirmed') !== 'on') return { error: 'أكّد أنك تريد تعيين كلمة مرور مؤقتة جديدة.' };
  const who = await manager();
  if ('error' in who) return { error: who.error };
  const result = await callAdminUsers(who.db, { action: 'set_password', user_id: userId });
  if (!result.ok) return { error: result.error };
  refresh();
  return { message: 'عُيّنت كلمة مرور مؤقتة وأُنهيت جلسات الحساب. انسخها الآن؛ لن تظهر مرة أخرى.', password: String(result.data.temporary_password), userId };
}

export async function changeEmail(_: UserActionResult, form: FormData): Promise<UserActionResult> {
  const input = parseEmailForm(form);
  if ('error' in input) return { error: input.error };
  const who = await manager();
  if ('error' in who) return { error: who.error };
  const result = await callAdminUsers(who.db, { action: 'set_email', user_id: input.value.userId, email: input.value.email });
  if (!result.ok) return { error: result.error };
  refresh();
  return { message: 'تم تعديل البريد الإلكتروني.' };
}

export async function saveTrainerProfile(_: UserActionResult, form: FormData): Promise<UserActionResult> {
  const input = parseTrainerProfileForm(form);
  if ('error' in input) return { error: input.error };
  const who = await manager();
  if ('error' in who) return { error: who.error };
  const { error } = await who.db.rpc('trainer_profile_save', { target: input.value.userId, new_bio: input.value.bio, new_specialty: input.value.specialty, expected_version: input.value.version });
  if (error) return { error: error.code === '40001' ? 'تغيّر الملف منذ فتح الصفحة. أعد تحميل الصفحة ثم عدّل مجددًا.' : error.code === '42501' ? 'ليست لديك صلاحية هذا الإجراء.' : 'تعذر حفظ ملف المدرب. راجع البيانات وأعد المحاولة.' };
  refresh();
  revalidatePath('/admin/training', 'layout');
  return { message: 'حُفظ ملف المدرب.' };
}

export async function changeName(_: UserActionResult, form: FormData): Promise<UserActionResult> {
  const input = parseNameForm(form);
  if ('error' in input) return { error: input.error };
  const who = await manager();
  if ('error' in who) return { error: who.error };
  const { error } = await who.db.rpc('admin_users_set_name', { target: input.value.userId, full_name: input.value.name });
  if (error) return { error: error.code === '42501' ? 'ليست لديك صلاحية هذا الإجراء.' : 'تعذر حفظ الاسم. راجع البيانات وأعد المحاولة.' };
  refresh();
  return { message: 'تم تعديل الاسم.' };
}

export async function changeAccountStatus(_: UserActionResult, form: FormData): Promise<UserActionResult> {
  const input = parseStatusForm(form);
  if ('error' in input) return { error: input.error };
  const who = await manager();
  if ('error' in who) return { error: who.error };
  const result = await callAdminUsers(who.db, { action: 'set_status', user_id: input.value.userId, enabled: input.value.enabled, reason: input.value.reason });
  if (!result.ok) return { error: result.error };
  refresh();
  return { message: input.value.enabled ? 'تم تفعيل الحساب.' : 'تم تعطيل الحساب وإنهاء جلساته.' };
}
