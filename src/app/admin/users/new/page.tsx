import Link from 'next/link';
import { readRoles } from '@/lib/access/roles-server';
import { CreateUserForm } from '@/components/users/create-user-form';
export const metadata = { title: 'إنشاء حساب' };
export const dynamic = 'force-dynamic';
export default async function NewUserPage({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  const { role: wanted } = await searchParams;
  const { roles, context } = await readRoles('users.manage');
  // Only roles the administrator could grant themselves: the database enforces the same rule.
  const held = new Set(context.permissions);
  const isAdmin = context.roles.includes('system_admin');
  const grantable = roles.filter((r) => r.active && (isAdmin || (r.name !== 'system_admin' && r.permissions.every((p) => held.has(p)))))
    .map((r) => ({ name: r.name, label: r.label, description: r.description }));
  return <><div className="page-heading"><span className="eyebrow">المستخدمون</span><h1>إنشاء حساب</h1>
    <p>أدخل الاسم والبريد واختر الأدوار. يولّد النظام كلمة مرور مؤقتة تظهر مرة واحدة.</p></div>
    <p><Link href="/admin/users">← رجوع إلى المستخدمين</Link></p>
    <CreateUserForm roles={grantable} defaultRoles={typeof wanted === 'string' && grantable.some((r) => r.name === wanted) ? [wanted] : []} /></>;
}
