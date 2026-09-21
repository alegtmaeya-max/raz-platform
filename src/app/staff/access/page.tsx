import Link from 'next/link';
import { redirect } from 'next/navigation';
import { StaffLogin } from '@/components/staff-login';
import { supabaseConfig } from '@/lib/config';
import { readAccess } from '@/lib/access/server';
export const metadata = { title: 'دخول فريق راز' };
export const dynamic = 'force-dynamic';
export default async function StaffAccess() {
  const access = await readAccess();
  if (access.kind === 'unavailable') throw new Error('Staff authentication is temporarily unavailable');
  if (access.kind === 'session' && access.context.session_valid && access.context.status === 'active' && access.context.roles.length) {
    redirect(access.context.staff_verified ? '/admin' : '/staff/mfa');
  }
  return <main id="main" tabIndex={-1} className="container section"><div className="access-shell">
    <div className="page-heading"><span className="eyebrow">مساحة فريق راز</span><h1>دخول الموظفين</h1><p>استخدم حساب العمل المخصص لك، ثم أكمل التحقق بتطبيق المصادقة.</p></div>
    <section className="panel"><StaffLogin enabled={Boolean(supabaseConfig())} /></section>
    <p className="hint staff-bottom">الحسابات مخصصة لفريق العمل. لتفعيل حسابك أو استعادته تواصل مع مسؤول المركز.</p>
    <Link href="/access">هل أنت متدرب؟ ادخل إلى دورتك</Link>
  </div></main>;
}
