import Link from 'next/link';
import { redirect } from 'next/navigation';
import { StaffLogin } from '@/components/staff-login';
import { supabaseConfig } from '@/lib/config';
import { readAccess } from '@/lib/access/server';
export const metadata = { title: 'دخول فريق راز' };
export const dynamic = 'force-dynamic';
export default async function StaffAccess({ searchParams }: { searchParams: Promise<{ reset?: string | string[] }> }) {
  const { reset } = await searchParams;
  const access = await readAccess();
  if (access.kind === 'unavailable') throw new Error('Staff authentication is temporarily unavailable');
  if (access.kind === 'session' && access.context.session_valid && access.context.must_change_password) redirect('/account/password');
  if (access.kind === 'session' && access.context.session_valid && access.context.status === 'active' && access.context.roles.length) {
    redirect(access.context.staff_verified ? '/admin' : '/access-denied?portal=staff');
  }
  return <main id="main" tabIndex={-1} className="container section"><div className="access-shell">
    <div className="page-heading"><span className="eyebrow">مساحة فريق راز</span><h1>دخول الموظفين</h1><p>ادخل ببريد العمل وكلمة المرور للوصول إلى لوحة التحكم.</p></div>
    {reset === 'done' && <div className="notice" role="status">تم تغيير كلمة المرور. ادخل الآن بكلمة المرور الجديدة.</div>}
    <section className="panel"><StaffLogin enabled={Boolean(supabaseConfig())} /></section>
    <p className="hint staff-bottom">الحسابات مخصصة لفريق العمل. لتفعيل حسابك أو استعادته تواصل مع مسؤول المركز.</p>
    <Link href="/access">هل أنت متدرب؟ ادخل إلى دورتك</Link>
  </div></main>;
}
