import Link from 'next/link';
import { readRoles } from '@/lib/access/roles-server';
import { permissionLabel } from '@/lib/access/permissions';
import { RoleEditor } from '@/components/role-editor';
import '@/components/role-editor.css';
export const metadata = { title: 'الأدوار والصلاحيات' };
export default async function RolesPage() {
  const { roles, context } = await readRoles('roles.manage');
  return <>
    <div className="page-heading"><span className="eyebrow">إدارة الوصول</span><h1>الأدوار والصلاحيات</h1>
      <p>أنشئ أدوارًا جديدة وحدّد صلاحيات كل دور. تُمنح الأدوار للأشخاص من صفحة <Link href="/admin/accounts">الفريق والصلاحيات</Link>.</p></div>
    {!context.mfa_recent && <div className="notice workspace-note"><p>سجّل الدخول مجددًا قبل تعديل دور.</p><Link href="/staff/access">تسجيل الدخول</Link></div>}
    <section className="panel workspace-note" aria-labelledby="new-role-heading">
      <details><summary id="new-role-heading"><strong>إنشاء دور جديد</strong></summary><RoleEditor /></details>
    </section>
    <div className="role-list workspace-note">{roles.map((role) => <article className="panel role-card" key={role.name}>
      <details>
        <summary><strong>{role.label}</strong>
          <span className="role-badge">{role.is_system ? 'دور أساسي' : 'دور مخصص'}</span>
          {!role.active && <span className="role-badge disabled">معطّل</span>}
          <span className="hint">{role.holders.toLocaleString('ar-SA')} {role.holders === 1 ? 'حامل' : 'حاملين'}</span></summary>
        {role.description && <p>{role.description}</p>}
        <ul className="role-chips" aria-label="الصلاحيات">{role.permissions.length ? role.permissions.map((key) => <li key={key}>{permissionLabel(key)}</li>) : <li>بلا صلاحيات</li>}</ul>
        <RoleEditor role={role} />
      </details>
    </article>)}</div>
  </>;
}
