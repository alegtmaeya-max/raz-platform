import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { signOut } from '@/lib/access/actions';
import { WorkspaceSidebar, type WorkspaceNavItem } from '@/components/workspace-sidebar';
import './workspace.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة فريق راز' };
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { context } = await requireStaff();
  const systemAdmin = context.roles.includes('system_admin');
  const trainingAdmin = context.roles.includes('training_admin');
  const links: WorkspaceNavItem[] = [
    { href: '/admin', label: 'نظرة عامة' },
    ...(trainingAdmin && productModulesEnabled() ? [{ href: '/admin/operations', label: 'التسجيل وتشغيل الدفعات', match: 'section' as const }] : []),
    ...(context.roles.includes('support') && productModulesEnabled() ? [{ href: '/admin/support', label: 'تذاكر الدعم', match: 'section' as const }] : []),
    ...(trainingAdmin ? [{ href: '/admin/training', label: 'إدارة التدريب', match: 'section' as const }] : systemAdmin ? [{ href: '/admin/accounts#training-access', label: 'تفعيل إدارة التدريب' }] : []),
    ...(context.roles.includes('trainer') ? [{ href: '/trainer', label: 'دفعاتي كمدرب', match: 'section' as const }] : []),
    ...(systemAdmin ? [{ href: '/admin/accounts', label: 'الحسابات والصلاحيات' }, { href: '/admin/audit', label: 'سجل الإجراءات' }] : []),
    { href: '/admin/security', label: 'أمان الحساب' },
    { href: '/my-courses', label: 'دوراتي كمتدرب', match: 'section' },
  ];
  return <main id="main" tabIndex={-1} className="container section workspace">
    <WorkspaceSidebar title="فريق راز" eyebrow="مساحة العمل" description={context.roles.map((r) => ROLE_LABELS[r]).join('، ')} label="أقسام مساحة العمل" links={links}>
      <form action={signOut}><button className="button secondary">تسجيل الخروج</button></form>
    </WorkspaceSidebar><div className="workspace-content">{children}</div>
  </main>;
}

