import { requireStaff } from '@/lib/access/server';
import { signOut } from '@/lib/access/actions';
import { WorkspaceSidebar } from '@/components/workspace-sidebar';
import '../admin/workspace.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة المدرب' };
export default async function TrainerLayout({ children }: { children: React.ReactNode }) {
  await requireStaff('trainer.portal');
  return <main id="main" tabIndex={-1} className="workspace"><WorkspaceSidebar title="لوحة تحكم راز" eyebrow="مساحة المدرب" label="أقسام المدرب" links={[
    { href: '/trainer', label: 'دفعاتي', match: 'section', icon: 'trainer' },
    { href: '/admin', label: 'الرئيسية', icon: 'home' },
    { href: '/admin/security', label: 'أمان الحساب', icon: 'security', group: 'account' },
    { href: '/', label: 'عرض الموقع', icon: 'site', group: 'account' },
  ]}><form action={signOut}><button className="button secondary">تسجيل الخروج</button></form></WorkspaceSidebar><div className="workspace-content">{children}</div></main>;
}
