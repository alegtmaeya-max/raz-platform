'use client';
import { useActionState, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { changeRole, changeStatus, revokeSessions } from '@/app/admin/accounts/actions';
import type { ActionResult } from '@/lib/access/types';
import { accountChangeConfirmation, accountRoleSelectionComplete, type AccountChangeKind } from '@/lib/access/account-change-confirmation';
import { securityReasonError } from '@/lib/auth-field-validation';
import { SecurityReasonField } from '@/components/security-reason-field';
export type RoleOption = { name: string; label: string };
function ChangeForm({ userId, kind, active, roles }: { userId: string; kind: AccountChangeKind; active: boolean; roles: RoleOption[] }) {
  const id = useId();
  const action = kind === 'role' ? changeRole : kind === 'status' ? changeStatus : revokeSessions;
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(action, {});
  const [reason, setReason] = useState('');
  const [role, setRole] = useState('');
  const [roleTouched, setRoleTouched] = useState(false);
  const [roleAction, setRoleAction] = useState('');
  const [roleActionTouched, setRoleActionTouched] = useState(false);
  useEffect(() => { if (state.message) { setReason(''); setRole(''); setRoleTouched(false); setRoleAction(''); setRoleActionTouched(false); } }, [state]);
  return <form action={formAction} className="form-stack" aria-busy={pending} onSubmit={(event) => {
    const confirmation = accountChangeConfirmation(kind, active, roleAction, roles.find((r) => r.name === role)?.label ?? '');
    if (confirmation && !window.confirm(confirmation)) event.preventDefault();
  }}>
    <input type="hidden" name="user_id" value={userId} />
    {kind === 'role' && <><label htmlFor={`${id}-role`}>الدور</label><select id={`${id}-role`} name="role" required disabled={pending} value={role} onChange={event => setRole(event.target.value)} onBlur={() => setRoleTouched(true)} aria-invalid={roleTouched && !role} aria-describedby={`${id}-role-error`}><option value="">اختر الدور</option>{roles.map((r) => <option value={r.name} key={r.name}>{r.label}</option>)}</select><p id={`${id}-role-error`} className="form-error" aria-live="polite">{roleTouched && !role ? 'اختر الدور الذي تريد منحه أو سحبه.' : null}</p>
      <label htmlFor={`${id}-enabled`}>الإجراء</label><select id={`${id}-enabled`} name="enabled" required disabled={pending} value={roleAction} onChange={event => setRoleAction(event.target.value)} onBlur={() => setRoleActionTouched(true)} aria-invalid={roleActionTouched && !roleAction} aria-describedby={`${id}-enabled-error`}><option value="">اختر الإجراء</option><option value="true">منح الدور</option><option value="false">سحب الدور</option></select><p id={`${id}-enabled-error`} className="form-error" aria-live="polite">{roleActionTouched && !roleAction ? 'اختر منح الدور أو سحبه.' : null}</p></>}
    {kind === 'status' && <input type="hidden" name="enabled" value={active ? 'false' : 'true'} />}
    {kind === 'role'
      ? <><label htmlFor={`${id}-note`}>ملاحظة (اختيارية)</label><textarea id={`${id}-note`} name="reason" maxLength={500} rows={2} value={reason} onChange={event => setReason(event.target.value)} disabled={pending} aria-describedby={`${id}-note-hint`} /><p className="hint" id={`${id}-note-hint`}>يُسجَّل الإجراء في سجل الإجراءات تلقائيًا مع هوية المنفذ وتوقيته، وتُحفظ ملاحظتك إن كتبتها.</p></>
      : <SecurityReasonField id={`${id}-reason`} value={reason} onChange={setReason} disabled={pending} resetKey={state} hint="اكتب سببًا واضحًا؛ يحفظ مع هوية منفذ الإجراء وتوقيته." />}
    <button className="button secondary" disabled={pending || (kind === 'role' ? (!accountRoleSelectionComplete(role, roleAction) || (reason.trim().length > 0 && reason.trim().length < 3)) : Boolean(securityReasonError(reason)))}>{pending ? 'جارٍ الحفظ…' : kind === 'role' ? 'حفظ الصلاحية' : kind === 'status' ? active ? 'إيقاف الحساب' : 'تفعيل الحساب' : 'سحب الجلسات الحالية'}</button>
    <div role="status" aria-live="polite">{state.error && <><p className="form-error">{state.error}</p>{state.mfa && <Link href="/staff/access">تسجيل الدخول مجددًا</Link>}</>}{state.message && <p>{state.message}</p>}</div>
  </form>;
}
export function AccountControls({ userId, active, roles, hideStatus = false }: { userId: string; active: boolean; roles: RoleOption[]; hideStatus?: boolean }) {
  return <div className="account-controls"><details><summary>تعديل الصلاحيات</summary><ChangeForm userId={userId} kind="role" active={active} roles={roles} /></details>
    {!hideStatus && <details><summary>{active ? 'إيقاف الحساب' : 'تفعيل الحساب'}</summary><ChangeForm userId={userId} kind="status" active={active} roles={roles} /></details>}
    <details><summary>سحب الجلسات الحالية</summary><p className="hint">لا يحذف الحساب أو الأدوار. يلزم تسجيل الدخول مجددًا.</p><ChangeForm userId={userId} kind="sessions" active={active} roles={roles} /></details></div>;
}
