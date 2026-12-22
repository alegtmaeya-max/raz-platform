'use client';
import { useActionState, useId } from 'react';
import Link from 'next/link';
import { saveRole } from '@/app/admin/roles/actions';
import { permissionsByGroup } from '@/lib/access/permissions';
import type { RoleSummary } from '@/lib/access/roles';
import type { ActionResult } from '@/lib/access/types';
import './role-editor.css';
import { useSubmitConfirmation } from '@/components/ui/confirm-dialog';

export function RoleEditor({ role }: { role?: RoleSummary }) {
  const id = useId();
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(saveRole, {});
  const fixed = role?.name === 'system_admin';
  const { guard, dialog } = useSubmitConfirmation();
  const chosen = new Set(role?.permissions ?? []);
  return <form action={formAction} className="form-stack role-form" aria-busy={pending} onSubmit={(event) => {
    // Editing an existing role changes access for everyone who holds it, at once; creating a new one affects nobody yet.
    if (role) guard(event, { title: `حفظ تغييرات الدور «${role.label}»؟`, lead: 'ستسري الصلاحيات المعدّلة فورًا على كل حساب يحمل هذا الدور.', confirmLabel: 'حفظ الدور', tone: 'primary' });
  }}>
    {role && <><input type="hidden" name="name" value={role.name} /><input type="hidden" name="version" value={role.version} /></>}
    <label htmlFor={`${id}-label`}>اسم الدور <span className="training-required" aria-hidden="true">*</span></label>
    <input id={`${id}-label`} name="label" required minLength={2} maxLength={60} defaultValue={role?.label ?? ''} disabled={pending || fixed} />
    <label htmlFor={`${id}-description`}>وصف مختصر <span className="training-optional">(اختياري)</span></label>
    <textarea id={`${id}-description`} name="description" maxLength={300} rows={2} defaultValue={role?.description ?? ''} disabled={pending || fixed} />
    {permissionsByGroup().map((group) => <fieldset key={group.group} className="role-permissions" disabled={pending || fixed}>
      <legend>{group.label}</legend>
      {group.items.map((permission) => <label key={permission.key} className="role-permission">
        <input type="checkbox" name="permission" value={permission.key} defaultChecked={fixed || chosen.has(permission.key)} />
        <span><strong>{permission.label}</strong><small>{permission.description}</small></span>
      </label>)}
    </fieldset>)}
    {role?.is_system && <input type="hidden" name="active" value="on" />}
    {role && !role.is_system && <label className="role-permission"><input type="checkbox" name="active" value="on" defaultChecked={role.active} disabled={pending} /><span><strong>الدور مفعّل</strong><small>عند التعطيل يفقد حاملوه صلاحياته فورًا ويبقى الدور محفوظًا.</small></span></label>}
    {fixed ? <p className="hint">دور مدير النظام يملك كل الصلاحيات دائمًا ولا يمكن تعديله.</p>
      : <button className="button" disabled={pending}>{pending ? 'جارٍ الحفظ…' : role ? 'حفظ الدور' : 'إنشاء الدور'}</button>}
    {dialog}
    <div role="status" aria-live="polite">{state.error && <><p className="form-error">{state.error}</p>{state.mfa && <Link href="/staff/access">تسجيل الدخول مجددًا</Link>}</>}{state.message && <p>{state.message}</p>}</div>
  </form>;
}
