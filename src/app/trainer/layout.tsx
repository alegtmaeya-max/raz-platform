import { requireStaff } from '@/lib/access/server';
import { trainerNavLinks } from '@/lib/access/navigation';
import { readEnrollmentCount } from '@/lib/access/enrollment-count';
import { signOut } from '@/lib/access/actions';
import { WorkspaceSidebar } from '@/components/workspace-sidebar';
import '@fontsource/readex-pro/arabic-400.css';
import '@fontsource/readex-pro/arabic-500.css';
import '@fontsource/readex-pro/arabic-600.css';
import '@fontsource/readex-pro/latin-400.css';
import '@fontsource/readex-pro/latin-500.css';
import '@fontsource/readex-pro/latin-600.css';
import '@fontsource/noto-naskh-arabic/arabic-400.css';
import '@fontsource/noto-naskh-arabic/arabic-500.css';
import '../admin/workspace.css';
import '../admin/workspace-v2.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة المدرب' };
export default async function TrainerLayout({ children }: { children: React.ReactNode }) {
  const { db } = await requireStaff('trainer.portal');
  const enrollments = await readEnrollmentCount(db);
  return <main id="main" tabIndex={-1} className="workspace"><WorkspaceSidebar title="لوحة تحكم راز" eyebrow="مساحة المدرب" label="أقسام المدرب" links={trainerNavLinks(enrollments)}><form action={signOut}><button className="button secondary">تسجيل الخروج</button></form></WorkspaceSidebar><div className="workspace-content"><header className="workspace-top"><span /><p className="workspace-top-date">{new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}</p></header><div className="workspace-page">{children}</div></div></main>;
}
