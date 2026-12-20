import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LearnerEmailAuth } from '@/components/learner-email-auth';
import { supabaseConfig } from '@/lib/config';
import { readAccess } from '@/lib/access/server';
import { loadLegalCurrent } from '@/lib/legal/documents';
import { safeLearnerNext } from '@/lib/safe-next';
export const metadata = { title: 'دخول المتدرب' };
export const dynamic = 'force-dynamic';
export default async function Access({ searchParams }: { searchParams: Promise<{ next?: string | string[]; reset?: string | string[] }> }) {
  const { next: raw, reset } = await searchParams;
  const next = safeLearnerNext(typeof raw === 'string' ? raw : undefined);
  const access = await readAccess();
  if (access.kind === 'session' && access.context.session_valid && access.context.must_change_password) redirect('/account/password');
  if (access.kind === 'session' && access.context.session_valid && access.context.status === 'active') redirect(next);
  const enrolling = next.startsWith('/enroll/');
  const legal = await loadLegalCurrent();
  return <main id="main" tabIndex={-1} className="container section"><div className="access-shell">
    {enrolling && <ol className="steps" aria-label="خطوات التسجيل">
      <li data-state="done"><b aria-hidden="true">✓</b>الموعد</li>
      <li data-state="current" aria-current="step"><b aria-hidden="true">2</b>الحساب</li>
      <li data-state="todo"><b aria-hidden="true">3</b>التأكيد</li>
      <li data-state="todo"><b aria-hidden="true">4</b>تم</li>
    </ol>}
    <div className="page-heading"><span className="eyebrow">{enrolling ? 'خطوة واحدة قبل التسجيل' : 'أهلًا بك'}</span><h1>دخول المتدرب</h1><p>{enrolling ? 'ادخل بحسابك أو أنشئ حسابًا جديدًا ببريدك الإلكتروني، ثم نعيدك لتأكيد التسجيل مباشرة.' : 'ادخل ببريدك الإلكتروني وكلمة المرور، أو أنشئ حسابًا جديدًا للتسجيل في الدورات.'}</p></div>
    {reset === 'done' && <div className="notice" role="status">تم تغيير كلمة المرور. ادخل الآن بكلمة المرور الجديدة.</div>}
    <section className="panel"><LearnerEmailAuth enabled={Boolean(supabaseConfig())} next={next} legal={legal} /></section>
    <p className="hint staff-bottom"><Link href="/staff/access">دخول فريق راز إلى لوحة التحكم</Link></p>
  </div></main>;
}
