import { requireStaff } from '@/lib/access/server';
import { signOut } from '@/lib/access/actions';
import { WorkspaceSidebar } from '@/components/workspace-sidebar';
import '../admin/workspace.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة المدرب' };
export default async function TrainerLayout({ children }: { children: React.ReactNode }) {
  await requireStaff('trainer');
  return <main id="main" tabIndex={-1} className="container section workspace"><WorkspaceSidebar title="فريق التدريب" eyebrow="مساحة المدرب" label="أقسام المدرب" links={[{ href: '/trainer', label: 'دفعاتي', match: 'section' }, { href: '/admin', label: 'مساحة العمل' }, { href: '/admin/security', label: 'أمان الحساب' }]}><form action={signOut}><button className="button secondary">تسجيل الخروج</button></form></WorkspaceSidebar><div className="workspace-content">{children}</div></main>;
}
