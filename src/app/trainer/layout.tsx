import { requireStaff } from '@/lib/access/server';
import { trainerNavLinks } from '@/lib/access/navigation';
import { signOut } from '@/lib/access/actions';
import { WorkspaceSidebar } from '@/components/workspace-sidebar';
import '../admin/workspace.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة المدرب' };
export default async function TrainerLayout({ children }: { children: React.ReactNode }) {
  await requireStaff('trainer.portal');
  return <main id="main" tabIndex={-1} className="workspace"><WorkspaceSidebar title="لوحة تحكم راز" eyebrow="مساحة المدرب" label="أقسام المدرب" links={trainerNavLinks()}><form action={signOut}><button className="button secondary">تسجيل الخروج</button></form></WorkspaceSidebar><div className="workspace-content">{children}</div></main>;
}
