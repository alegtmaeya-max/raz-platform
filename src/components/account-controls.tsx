'use client';
import { useActionState, useId } from 'react';
import Link from 'next/link';
import { changeRole, changeStatus, revokeSessions } from '@/app/admin/accounts/actions';
import { ROLE_LABELS, STAFF_ROLES, type ActionResult } from '@/lib/access/types';
function ChangeForm({ userId, kind, active }: { userId: string; kind: 'role' | 'status' | 'sessions'; active: boolean }) {
  const id = useId();
  const action = kind === 'role' ? changeRole : kind === 'status' ? changeStatus : revokeSessions;
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(action, {});
  return <form action={formAction} className="form-stack" aria-busy={pending}>
    <input type="hidden" name="user_id" value={userId} />
    {kind === 'role' && <><label htmlFor={`${id}-role`}>الدور</label><select id={`${id}-role`} name="role" required disabled={pending}>{STAFF_ROLES.map((r) => <option value={r} key={r}>{ROLE_LABELS[r]}</option>)}</select>
      <label htmlFor={`${id}-enabled`}>الإجراء</label><select id={`${id}-enabled`} name="enabled" required disabled={pending}><option value="">اختر الإجراء</option><option value="true">منح الدور</option><option value="false">سحب الدور</option></select></>}
    {kind === 'status' && <input type="hidden" name="enabled" value={active ? 'false' : 'true'} />}
    <label htmlFor={`${id}-reason`}>سبب الإجراء</label><textarea id={`${id}-reason`} name="reason" required minLength={8} maxLength={500} disabled={pending} aria-describedby={`${id}-hint`} />
    <p className="hint" id={`${id}-hint`}>اكتب سببًا واضحًا؛ يحفظ مع هوية منفذ الإجراء وتوقيته.</p>
    <button className="button secondary" disabled={pending}>{pending ? 'جارٍ الحفظ…' : kind === 'role' ? 'حفظ الصلاحية' : kind === 'status' ? active ? 'إيقاف الحساب' : 'تفعيل الحساب' : 'سحب الجلسات الحالية'}</button>
    <div role="status" aria-live="polite">{state.error && <><p className="form-error">{state.error}</p><Link href="/staff/mfa">تأكيد التحقق الإضافي</Link></>}{state.message && <p>{state.message}</p>}</div>
  </form>;
}
export function AccountControls({ userId, active }: { userId: string; active: boolean }) {
  return <div className="account-controls"><details><summary>تعديل الصلاحيات</summary><ChangeForm userId={userId} kind="role" active={active} /></details>
    <details><summary>{active ? 'إيقاف الحساب' : 'تفعيل الحساب'}</summary><ChangeForm userId={userId} kind="status" active={active} /></details>
    <details><summary>سحب الجلسات الحالية</summary><p className="hint">لا يحذف الحساب أو الأدوار. يلزم تسجيل الدخول مجددًا.</p><ChangeForm userId={userId} kind="sessions" active={active} /></details></div>;
}
