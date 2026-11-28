import { ResetPassword } from '@/components/reset-password';
import { supabaseConfig } from '@/lib/config';
import { portalOf } from '@/lib/password-recovery';
export const metadata = { title: 'تعيين كلمة مرور جديدة', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: Promise<{ portal?: string | string[] }> }) {
  const { portal } = await searchParams;
  return <main id="main" tabIndex={-1} className="container section"><div className="access-shell">
    <div className="page-heading"><span className="eyebrow">مركز راز للتدريب</span><h1>تعيين كلمة مرور جديدة</h1><p>اختر كلمة مرور جديدة لحسابك.</p></div>
    <section className="panel"><ResetPassword portal={portalOf(Array.isArray(portal) ? portal[0] : portal)} enabled={Boolean(supabaseConfig())} /></section>
  </div></main>;
}
