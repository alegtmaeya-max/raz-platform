import { redirect } from 'next/navigation';
import { ForcePasswordChange } from '@/components/force-password-change';
import { readAccess } from '@/lib/access/server';
export const metadata = { title: 'تغيير كلمة المرور المؤقتة', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';
export default async function Page() {
  const access = await readAccess();
  if (access.kind === 'unavailable') throw new Error('Account access could not be verified');
  if (access.kind !== 'session' || !access.context.session_valid) redirect('/access');
  if (!access.context.must_change_password) redirect('/my-courses');
  return <main id="main" tabIndex={-1} className="container section"><div className="access-shell">
    <div className="page-heading"><span className="eyebrow">مركز راز للتدريب</span><h1>اختر كلمة مرور جديدة</h1>
      <p>أعطاك المسؤول كلمة مرور مؤقتة. اختر كلمة مرور خاصة بك قبل المتابعة؛ لا يمكن فتح أي صفحة أخرى قبل ذلك.</p></div>
    <section className="panel"><ForcePasswordChange /></section>
  </div></main>;
}
