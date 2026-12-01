'use client';
import { useActionState } from 'react';
import Link from 'next/link';
import { createUser, type UserActionResult } from '@/app/admin/users/actions';
import { TemporaryPassword } from './temporary-password';
import './user-admin.css';

export type GrantableRole = { name: string; label: string; description: string };

export function CreateUserForm({ roles, defaultRoles = [] }: { roles: GrantableRole[]; defaultRoles?: string[] }) {
  const [state, action, pending] = useActionState<UserActionResult, FormData>(createUser, {});
  if (state.password && state.userId) {
    return <section className="panel"><h2>تم إنشاء الحساب</h2>
      <TemporaryPassword password={state.password} email={state.email} />
      <div className="actions"><Link className="button secondary" href={`/admin/users/${state.userId}`}>فتح صفحة المستخدم</Link>
        <Link className="button secondary" href="/admin/users/new">إنشاء حساب آخر</Link></div></section>;
  }
  return <form action={action} className="panel form-stack" aria-busy={pending}>
    <label htmlFor="new-name">الاسم الكامل</label>
    <input id="new-name" name="full_name" required minLength={2} maxLength={160} autoComplete="off" disabled={pending} />
    <label htmlFor="new-email">البريد الإلكتروني</label>
    <input id="new-email" name="email" type="email" required maxLength={254} dir="ltr" autoComplete="off" disabled={pending} />
    <fieldset className="user-roles"><legend>الأدوار (اختياري)</legend>
      <p className="hint">من دون دور يكون الحساب حساب متدرب. المدرب هو حساب بدور «مدرب»؛ يُنشأ ملفه تلقائيًا ويُكمَل من صفحة المستخدم.</p>
      {roles.map((role) => <label key={role.name} className="user-role-option"><input type="checkbox" name="role" value={role.name} defaultChecked={defaultRoles.includes(role.name)} disabled={pending} />
        <span><strong>{role.label}</strong>{role.description && <small>{role.description}</small>}</span></label>)}
    </fieldset>
    <p className="hint">يولّد النظام كلمة مرور مؤقتة تظهر لك مرة واحدة. يغيّرها صاحب الحساب عند أول دخول.</p>
    <button className="button" disabled={pending}>{pending ? 'جارٍ الإنشاء…' : 'إنشاء الحساب'}</button>
    <div role="status" aria-live="polite">{state.error && <p className="form-error">{state.error}</p>}</div>
  </form>;
}
