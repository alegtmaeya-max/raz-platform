'use client';
import { useActionState, useState } from 'react';
import { changeAccountStatus, changeEmail, changeName, resetPassword, saveTrainerProfile, type UserActionResult } from '@/app/admin/users/actions';
import { SecurityReasonField } from '@/components/security-reason-field';
import { securityReasonError } from '@/lib/auth-field-validation';
import { TemporaryPassword } from './temporary-password';
import './user-admin.css';

function Status({ state }: { state: UserActionResult }) {
  return <div role="status" aria-live="polite">{state.error && <p className="form-error">{state.error}</p>}{state.message && <p>{state.message}</p>}</div>;
}

export function UserControls({ userId, name, email, active, self }: { userId: string; name: string; email: string; active: boolean; self: boolean }) {
  const [nameState, nameAction, namePending] = useActionState<UserActionResult, FormData>(changeName, {});
  const [emailState, emailAction, emailPending] = useActionState<UserActionResult, FormData>(changeEmail, {});
  const [passState, passAction, passPending] = useActionState<UserActionResult, FormData>(resetPassword, {});
  const [statusState, statusAction, statusPending] = useActionState<UserActionResult, FormData>(changeAccountStatus, {});
  const [reason, setReason] = useState('');
  return <div className="user-controls">
    <section className="panel"><h2>البيانات الأساسية</h2>
      <form action={nameAction} className="form-stack" aria-busy={namePending}><input type="hidden" name="user_id" value={userId} />
        <label htmlFor="edit-name">الاسم الكامل</label><input id="edit-name" name="full_name" defaultValue={name} required minLength={2} maxLength={160} disabled={namePending} />
        <button className="button secondary" disabled={namePending}>{namePending ? 'جارٍ الحفظ…' : 'حفظ الاسم'}</button><Status state={nameState} /></form>
      <form action={emailAction} className="form-stack" aria-busy={emailPending}><input type="hidden" name="user_id" value={userId} />
        <label htmlFor="edit-email">البريد الإلكتروني</label><input id="edit-email" name="email" type="email" defaultValue={email} dir="ltr" required maxLength={254} disabled={emailPending || self} />
        {self ? <p className="hint">لا تعدّل بريد حسابك من هنا.</p> : <button className="button secondary" disabled={emailPending}>{emailPending ? 'جارٍ الحفظ…' : 'حفظ البريد'}</button>}<Status state={emailState} /></form>
    </section>
    {!self && <section className="panel"><h2>كلمة مرور مؤقتة</h2>
      <p className="hint">تنهي جلسات الحساب الحالية، وتظهر لك الكلمة الجديدة مرة واحدة. سيُجبر صاحب الحساب على تغييرها قبل أي شيء آخر.</p>
      {passState.password
        ? <TemporaryPassword password={passState.password} />
        : <form action={passAction} className="form-stack" aria-busy={passPending}><input type="hidden" name="user_id" value={userId} />
            <label className="user-role-option"><input type="checkbox" name="confirmed" required disabled={passPending} /><span>أؤكد تعيين كلمة مرور مؤقتة جديدة لهذا الحساب</span></label>
            <button className="button secondary" disabled={passPending}>{passPending ? 'جارٍ التعيين…' : 'تعيين كلمة مرور مؤقتة'}</button></form>}
      <Status state={passState} /></section>}
    {!self && <section className="panel"><h2>{active ? 'تعطيل الحساب' : 'تفعيل الحساب'}</h2>
      <p className="hint">{active ? 'يُنهي جلساته فورًا ويمنعه من الدخول حتى يُفعَّل مجددًا. لا يحذف شيئًا.' : 'يسمح له بتسجيل الدخول مجددًا بكلمة مروره.'}</p>
      <form action={statusAction} className="form-stack" aria-busy={statusPending}><input type="hidden" name="user_id" value={userId} /><input type="hidden" name="enabled" value={active ? 'false' : 'true'} />
        <SecurityReasonField id="status-reason" value={reason} onChange={setReason} disabled={statusPending} resetKey={statusState} hint="يُحفظ السبب مع هوية منفذ الإجراء وتوقيته." />
        <button className="button secondary" disabled={statusPending || Boolean(securityReasonError(reason))}>{statusPending ? 'جارٍ الحفظ…' : active ? 'تعطيل الحساب' : 'تفعيل الحساب'}</button><Status state={statusState} /></form></section>}
  </div>;
}

/** Specialty and biography shown to trainees. The name follows the account name; the role switch lives in the roles section. */
export function TrainerProfileForm({ userId, name, bio, specialty, version, active, bioMax, specialtyMax }: { userId: string; name: string; bio: string; specialty: string; version: number; active: boolean; bioMax: number; specialtyMax: number }) {
  const [state, action, pending] = useActionState<UserActionResult, FormData>(saveTrainerProfile, {});
  return <form action={action} className="form-stack" aria-busy={pending}><input type="hidden" name="user_id" value={userId} /><input type="hidden" name="expected_version" value={version} />
    <p className="hint">الاسم الذي يراه المتدربون: <strong>{name}</strong> (يتبع اسم الحساب).{!active && ' الملف غير فعّال لأن دور «مدرب» مسحوب؛ يُعاد تفعيله عند منح الدور.'}</p>
    <label htmlFor="trainer-specialty">التخصص</label><input id="trainer-specialty" name="specialty" defaultValue={specialty} maxLength={specialtyMax} disabled={pending} />
    <label htmlFor="trainer-bio">النبذة التعريفية</label><textarea id="trainer-bio" name="bio" defaultValue={bio} rows={5} maxLength={bioMax} disabled={pending} />
    <button className="button secondary" disabled={pending}>{pending ? 'جارٍ الحفظ…' : 'حفظ ملف المدرب'}</button><Status state={state} /></form>;
}
