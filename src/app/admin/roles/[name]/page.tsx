import Link from 'next/link';
import { notFound } from 'next/navigation';
import { readRoles } from '@/lib/access/roles-server';
import { count } from '@/lib/format/plural';
import { RoleEditor } from '@/components/role-editor';
import { PageHeader } from '@/components/ui/page-header';
import '@/components/role-editor.css';
export const metadata = { title: 'تعديل دور' };
export default async function EditRolePage({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const { roles, context } = await readRoles('roles.manage');
  const role = roles.find(r => r.name === decodeURIComponent(name));
  if (!role) notFound();
  return <>
    <PageHeader eyebrow="الأدوار والصلاحيات" title={role.label} description={<>{count(role.holders, 'member')} · <Link href="/admin/roles">العودة إلى الأدوار</Link></>} />
    {!context.mfa_recent && <div className="notice workspace-note"><p>سجّل الدخول مجددًا قبل تعديل دور.</p><Link href="/staff/access">تسجيل الدخول</Link></div>}
    <section className="panel ui-form-column"><RoleEditor role={role} /></section>
  </>;
}
