'use server';
import { revalidatePath } from 'next/cache';
import { readAccess } from '@/lib/access/server';
import { isStaffRole, staffAccessDecision, validChangeInput, type ActionResult } from '@/lib/access/types';

type Change = 'role' | 'status' | 'sessions';
async function changeAccount(form: FormData, change: Change): Promise<ActionResult> {
  const input = validChangeInput(form);
  if (!input) return { error: 'راجع معرف الحساب، واكتب سببًا واضحًا من ٨ إلى ٥٠٠ حرف.' };
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' };
  const decision = staffAccessDecision(access.context, 'system_admin', true);
  if (decision === 'reauth' || decision === 'mfa') return { error: 'يلزم تأكيد التحقق الإضافي مجددًا قبل هذا الإجراء.' };
  if (decision !== 'allow') return { error: 'هذه العملية غير متاحة لصلاحيات حسابك الحالية.' };
  const params = { target_user_id: input.userId, reason: input.reason };
  const enabled = form.get('enabled');
  let result;
  if (change === 'role') {
    const role = form.get('role');
    if (typeof role !== 'string' || !isStaffRole(role) || !['true', 'false'].includes(String(enabled))) return { error: 'اختر دورًا وإجراءً صحيحين.' };
    result = await access.db.rpc('admin_set_role', { ...params, role_name: role, enabled: enabled === 'true' });
  } else if (change === 'status') {
    if (!['true', 'false'].includes(String(enabled))) return { error: 'اختر حالة الحساب المطلوبة.' };
    result = await access.db.rpc('admin_set_account_status', { ...params, enabled: enabled === 'true' });
  } else {
    result = await access.db.rpc('admin_revoke_sessions', params);
  }
  if (result.error) {
    // Keep SQL, provider details and personal fields out of client errors.
    return { error: 'لم يُحفظ التغيير. قد تكون الصلاحية أو حالة الحساب تغيرت، أو يمنع الإجراء حماية آخر مدير. أعد التحقق وحدّث الصفحة.' };
  }
  revalidatePath('/admin/accounts'); revalidatePath('/admin/audit'); revalidatePath('/admin', 'layout');
  return { message: change === 'sessions' ? 'تم سحب وصول الجلسات الحالية. يستطيع صاحب الحساب تسجيل الدخول من جديد إذا كان مفعّلًا.' : 'تم حفظ التغيير وتسجيل الإجراء.' };
}
export async function changeRole(_previous: ActionResult, form: FormData): Promise<ActionResult> { return changeAccount(form, 'role'); }
export async function changeStatus(_previous: ActionResult, form: FormData): Promise<ActionResult> { return changeAccount(form, 'status'); }
export async function revokeSessions(_previous: ActionResult, form: FormData): Promise<ActionResult> { return changeAccount(form, 'sessions'); }
