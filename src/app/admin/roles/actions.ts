'use server';
import { revalidatePath } from 'next/cache';
import { readAccess } from '@/lib/access/server';
import { staffAccessDecision, type ActionResult } from '@/lib/access/types';
import { parseRoleForm, roleSaveFailure } from '@/lib/access/roles';

export async function saveRole(_previous: ActionResult, form: FormData): Promise<ActionResult> {
  const input = parseRoleForm(form);
  if ('error' in input) return { error: input.error };
  const access = await readAccess();
  if (access.kind !== 'session') return { error: 'تعذر التحقق من الجلسة. أعد تسجيل الدخول ثم حاول مجددًا.' };
  const decision = staffAccessDecision(access.context, 'roles.manage', true);
  if (decision === 'reauth' || decision === 'mfa') return { error: 'انتهت صلاحية جلستك. سجّل الدخول مجددًا ثم أعد المحاولة.', mfa: true };
  if (decision !== 'allow') return { error: 'هذه العملية غير متاحة لصلاحيات حسابك الحالية.' };
  const { error } = await access.db.rpc('role_save', {
    target_name: input.name, label: input.label, description: input.description, permission_keys: input.permissions,
    active: input.active, expected_version: input.version,
  });
  if (error) return { error: roleSaveFailure(error) };
  revalidatePath('/admin/roles'); revalidatePath('/admin/accounts'); revalidatePath('/admin', 'layout');
  return { message: input.name ? 'حُفظ الدور. تسري التغييرات على حاملي الدور فورًا.' : 'أُنشئ الدور. امنحه لمن تريد من صفحة الفريق والصلاحيات.' };
}
