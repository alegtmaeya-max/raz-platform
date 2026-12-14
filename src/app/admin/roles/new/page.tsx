import Link from 'next/link';
import { readRoles } from '@/lib/access/roles-server';
import { RoleEditor } from '@/components/role-editor';
import { PageHeader } from '@/components/ui/page-header';
import '@/components/role-editor.css';
export const metadata = { title: 'دور جديد' };
export default async function NewRolePage() {
  const { context } = await readRoles('roles.manage');
  return <>
    <PageHeader eyebrow="الأدوار والصلاحيات" title="دور جديد" description={<>اختر اسمًا للدور وحدّد صلاحياته. <Link href="/admin/roles">العودة إلى الأدوار</Link></>} />
    {!context.mfa_recent && <div className="notice workspace-note"><p>سجّل الدخول مجددًا قبل إنشاء دور.</p><Link href="/staff/access">تسجيل الدخول</Link></div>}
    <section className="panel ui-form-column"><RoleEditor /></section>
  </>;
}
