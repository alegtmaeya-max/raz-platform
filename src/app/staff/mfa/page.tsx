import { redirect } from 'next/navigation';
import { StaffMfa } from '@/components/staff-mfa';
import { readAccess } from '@/lib/access/server';
import { signOut } from '@/lib/access/actions';
export const metadata = { title: 'التحقق الإضافي' };
export const dynamic = 'force-dynamic';
export default async function StaffMfaPage() {
  const access = await readAccess();
  if (access.kind === 'unavailable') throw new Error('Staff access could not be verified');
  if (access.kind !== 'session') redirect('/staff/access');
  if (!access.context.session_valid) redirect('/staff/access?session=expired');
  if (access.context.status !== 'active' || !access.context.roles.length) redirect('/access-denied');
  return <main id="main" tabIndex={-1} className="container section"><div className="access-shell">
    <div className="page-heading"><span className="eyebrow">حماية حساب العمل</span><h1>التحقق الإضافي</h1><p>أكمل التحقق بتطبيق المصادقة للوصول إلى مساحة العمل والإجراءات الحساسة.</p></div>
    <section className="panel"><StaffMfa /></section>
    <form action={signOut}><button className="text-button">تسجيل الخروج</button></form>
  </div></main>;
}
