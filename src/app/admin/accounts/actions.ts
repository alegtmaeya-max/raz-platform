'use server';
import { revalidatePath } from 'next/cache';
import { readAccess } from '@/lib/access/server';
import { accountChangeFailure } from '@/lib/access/account-change-errors';
import { staffAccessDecision, validChangeInput, validRoleChangeInput, type ActionResult } from '@/lib/access/types';

type Change = 'role' | 'status' | 'sessions';
async function changeAccount(form: FormData, change: Change): Promise<ActionResult> {
  const roleInput = change === 'role' ? validRoleChangeInput(form) : null;
  const input = change === 'role' ? (roleInput && { userId: roleInput.userId, reason: roleInput.note ?? '' }) : validChangeInput(form);
  if (!input) return { error: change === 'role' ? 'راجع الدور المحدد. الملاحظة اختيارية، وإن كتبتها فمن ٣ إلى ٥٠٠ حرف.' : 'راجع معرف الحساب، واكتب سببًا واضحًا من ٨ إلى ٥٠٠ حرف.' };
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' };
  const decision = staffAccessDecision(access.context, change === 'role' ? 'roles.manage' : 'users.manage', true);
  if (decision === 'reauth' || decision === 'mfa') return { error: 'انتهت صلاحية جلستك. سجّل الدخول مجددًا ثم أعد المحاولة.', mfa: true };
  if (decision !== 'allow') return { error: 'هذه العملية غير متاحة لصلاحيات حسابك الحالية.' };
  const params = { target_user_id: input.userId, reason: input.reason };
  const enabled = form.get('enabled');
  let result;
  if (change === 'role') {
    if (!roleInput || !['true', 'false'].includes(String(enabled))) return { error: 'اختر دورًا وإجراءً صحيحين.' };
    result = await access.db.rpc('admin_set_role', { target_user_id: roleInput.userId, reason: roleInput.note, role_name: roleInput.role, enabled: enabled === 'true' });
  } else if (change === 'status') {
    if (!['true', 'false'].includes(String(enabled))) return { error: 'اختر حالة الحساب المطلوبة.' };
    result = await access.db.rpc('admin_set_account_status', { ...params, enabled: enabled === 'true' });
  } else {
    result = await access.db.rpc('admin_revoke_sessions', params);
  }
  if (result.error) return accountChangeFailure(result.error);
  revalidatePath('/admin/accounts'); revalidatePath('/admin/users', 'layout'); revalidatePath('/admin/audit'); revalidatePath('/admin', 'layout');
  return { message: change === 'sessions' ? 'تم سحب وصول الجلسات الحالية. يستطيع صاحب الحساب تسجيل الدخول من جديد إذا كان مفعّلًا.' : 'تم حفظ التغيير وتسجيل الإجراء.' };
}
export async function changeRole(_previous: ActionResult, form: FormData): Promise<ActionResult> { return changeAccount(form, 'role'); }
export async function changeStatus(_previous: ActionResult, form: FormData): Promise<ActionResult> { return changeAccount(form, 'status'); }
export async function revokeSessions(_previous: ActionResult, form: FormData): Promise<ActionResult> { return changeAccount(form, 'sessions'); }
