'use client';
import { useActionState } from 'react';
import { changeAccountStatus, changeEmail, changeName, resetPassword, saveTrainerProfile, type UserActionResult } from '@/app/admin/users/actions';
import { TemporaryPassword } from './temporary-password';
import { RemovalButton, RestoreButton } from '@/components/ui/removal-dialog';
import { useSubmitConfirmation } from '@/components/ui/confirm-dialog';
import './user-admin.css';

function Status({ state }: { state: UserActionResult }) {
  return <div role="status" aria-live="polite">{state.error && <p className="form-error">{state.error}</p>}{state.message && <p>{state.message}</p>}</div>;
}

export function UserControls({ userId, name, email, active, archived = false, self }: { userId: string; name: string; email: string; active: boolean; archived?: boolean; self: boolean }) {
  const [nameState, nameAction, namePending] = useActionState<UserActionResult, FormData>(changeName, {});
  const [emailState, emailAction, emailPending] = useActionState<UserActionResult, FormData>(changeEmail, {});
  const [passState, passAction, passPending] = useActionState<UserActionResult, FormData>(resetPassword, {});
  const [statusState, statusAction, statusPending] = useActionState<UserActionResult, FormData>(changeAccountStatus, {});
  const emailConfirm = useSubmitConfirmation(), passConfirm = useSubmitConfirmation(), statusConfirm = useSubmitConfirmation();
  return <div className="user-controls">
    <section className="panel"><h2>البيانات الأساسية</h2>
      <form action={nameAction} className="form-stack" aria-busy={namePending}><input type="hidden" name="user_id" value={userId} />
        <label htmlFor="edit-name">الاسم الكامل</label><input id="edit-name" name="full_name" defaultValue={name} required minLength={2} maxLength={160} disabled={namePending} />
        <button className="button secondary" disabled={namePending}>{namePending ? 'جارٍ الحفظ…' : 'حفظ الاسم'}</button><Status state={nameState} /></form>
      <form action={emailAction} className="form-stack" aria-busy={emailPending} onSubmit={(event) => {
        const next = String(new FormData(event.currentTarget).get('email') ?? '').trim().toLowerCase();
        if (next === email.trim().toLowerCase()) return;
        emailConfirm.guard(event, { title: 'تغيير البريد الإلكتروني؟', lead: 'سيدخل صاحب الحساب بالبريد الجديد بدل الحالي، وتصله رسائل الحساب عليه.', confirmLabel: 'تغيير البريد' });
      }}><input type="hidden" name="user_id" value={userId} />
        <label htmlFor="edit-email">البريد الإلكتروني</label><input id="edit-email" name="email" type="email" defaultValue={email} dir="ltr" required maxLength={254} disabled={emailPending || self} />
        {self ? <p className="hint">لا تعدّل بريد حسابك من هنا.</p> : <button className="button secondary" disabled={emailPending}>{emailPending ? 'جارٍ الحفظ…' : 'حفظ البريد'}</button>}{emailConfirm.dialog}<Status state={emailState} /></form>
    </section>
    {!self && archived && <section className="panel"><h2>حساب مؤرشف</h2><p className="hint">الحساب موقوف ومخفي من القوائم، واسمه باقٍ في السجلات والشهادات. الاستعادة تعيده نشطًا بكلمة مروره الحالية.</p><RestoreButton entity="user" id={userId} label="استعادة الحساب" /></section>}
    {!self && !archived && <section className="panel"><h2>كلمة مرور مؤقتة</h2>
      <p className="hint">تنهي جلسات الحساب الحالية، وتظهر لك الكلمة الجديدة مرة واحدة. سيُجبر صاحب الحساب على تغييرها قبل أي شيء آخر.</p>
      {passState.password
        ? <TemporaryPassword password={passState.password} />
        : <form action={passAction} className="form-stack" aria-busy={passPending} onSubmit={(event) => passConfirm.guard(event, { title: 'تعيين كلمة مرور مؤقتة؟',
            lead: `ستُنهى جلسات «${name}» الحالية، وتظهر لك كلمة المرور الجديدة مرة واحدة فقط.`, effects: ['سيُجبر صاحب الحساب على تغييرها قبل أي شيء آخر.'], confirmLabel: 'تعيين كلمة مؤقتة' })}>
            <input type="hidden" name="user_id" value={userId} /><input type="hidden" name="confirmed" value="on" />
            <button className="button secondary" disabled={passPending}>{passPending ? 'جارٍ التعيين…' : 'تعيين كلمة مرور مؤقتة'}</button>{passConfirm.dialog}</form>}
      <Status state={passState} /></section>}
    {!self && !archived && <section className="panel"><h2>{active ? 'تعطيل الحساب' : 'تفعيل الحساب'}</h2>
      <p className="hint">{active ? 'يُنهي جلساته فورًا ويمنعه من الدخول حتى يُفعَّل مجددًا. لا يحذف شيئًا.' : 'يسمح له بتسجيل الدخول مجددًا بكلمة مروره.'}</p>
      <form action={statusAction} className="form-stack" aria-busy={statusPending} onSubmit={(event) => statusConfirm.guard(event, active
          ? { title: 'تعطيل الحساب؟', lead: `سيُنهى دخول «${name}» فورًا ولن يستطيع تسجيل الدخول حتى يُفعَّل مجددًا.`, effects: ['لا يُحذف شيء من بياناته.'], confirmLabel: 'تعطيل الحساب' }
          : { title: 'تفعيل الحساب؟', lead: `سيستطيع «${name}» تسجيل الدخول مجددًا بكلمة مروره، وتعود إليه صلاحياته.`, confirmLabel: 'تفعيل الحساب', tone: 'primary' })}><input type="hidden" name="user_id" value={userId} /><input type="hidden" name="enabled" value={active ? 'false' : 'true'} />
        <button className="button secondary" disabled={statusPending}>{statusPending ? 'جارٍ الحفظ…' : active ? 'تعطيل الحساب' : 'تفعيل الحساب'}</button>{statusConfirm.dialog}<Status state={statusState} /></form></section>}
      {!self && !archived && <section className="panel"><h2>حذف الحساب</h2><p className="hint">يُحذف نهائيًا إن لم يفعل شيئًا في النظام؛ وإلا يُؤرشف فيُوقف ويختفي من القوائم وتبقى سجلاته. تخبرك النافذة بما سيحدث قبل التأكيد.</p><RemovalButton entity="user" id={userId} label="حذف أو أرشفة الحساب" afterHref="/admin/users" /></section>}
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
