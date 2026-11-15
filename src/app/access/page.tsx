import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LearnerEmailAuth } from '@/components/learner-email-auth';
import { supabaseConfig } from '@/lib/config';
import { readAccess } from '@/lib/access/server';
import { safeLearnerNext } from '@/lib/safe-next';
export const metadata = { title: 'دخول المتدرب' };
export const dynamic = 'force-dynamic';
export default async function Access({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next: raw } = await searchParams;
  const next = safeLearnerNext(typeof raw === 'string' ? raw : undefined);
  const access = await readAccess();
  if (access.kind === 'session' && access.context.session_valid && access.context.status === 'active') redirect(next);
  return <main id="main" tabIndex={-1} className="container section"><div className="access-shell">
    <div className="page-heading"><span className="eyebrow">أهلًا بك</span><h1>دخول المتدرب</h1><p>ادخل ببريدك الإلكتروني وكلمة المرور، أو أنشئ حسابًا جديدًا للتسجيل في الدورات.</p></div>
    <section className="panel"><LearnerEmailAuth enabled={Boolean(supabaseConfig())} next={next} /></section>
    <p className="hint staff-bottom"><Link href="/staff/access">دخول فريق راز إلى لوحة التحكم</Link></p>
  </div></main>;
}
