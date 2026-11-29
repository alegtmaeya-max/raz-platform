import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS, hasStaffRole } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { signOut } from '@/lib/access/actions';
import { WorkspaceSidebar, type WorkspaceNavItem } from '@/components/workspace-sidebar';
import './workspace.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة فريق راز' };
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { context } = await requireStaff();
  const systemAdmin = context.roles.includes('system_admin');
  const trainingAdmin = hasStaffRole(context, 'training_admin');
  const product = productModulesEnabled();
  const links: WorkspaceNavItem[] = [
    { href: '/admin', label: 'الرئيسية', icon: 'home' },
    ...(trainingAdmin ? [{ href: '/admin/training', label: 'الدورات والمواعيد', match: 'section' as const, icon: 'courses' as const }] : systemAdmin ? [{ href: '/admin/accounts#training-access', label: 'تفعيل إدارة الدورات', icon: 'courses' as const }] : []),
    ...(hasStaffRole(context, 'support') && product ? [{ href: '/admin/support', label: 'رسائل المتدربين', match: 'section' as const, icon: 'support' as const }] : []),
    ...(hasStaffRole(context, 'trainer') ? [{ href: '/trainer', label: 'دفعاتي كمدرب', match: 'section' as const, icon: 'trainer' as const }] : []),
    ...(trainingAdmin && product ? [{ href: '/admin/operations', label: 'إعدادات التسجيل', icon: 'settings' as const }] : []),
    ...(trainingAdmin || systemAdmin ? [{ href: '/admin/organization', label: 'بيانات الجهة', icon: 'settings' as const }] : []),
    ...(trainingAdmin || systemAdmin ? [{ href: '/admin/legal', label: 'النصوص القانونية', icon: 'audit' as const }] : []),
    ...(systemAdmin ? [{ href: '/admin/accounts', label: 'الفريق والصلاحيات', icon: 'team' as const }, { href: '/admin/audit', label: 'سجل الإجراءات', icon: 'audit' as const }] : []),
    { href: '/admin/security', label: 'أمان الحساب', icon: 'security', group: 'account' },
    { href: '/my-courses', label: 'دوراتي كمتدرب', match: 'section', icon: 'learner', group: 'account' },
    { href: '/', label: 'عرض الموقع', icon: 'site', group: 'account' },
  ];
  return <main id="main" tabIndex={-1} className="workspace">
    <WorkspaceSidebar title="لوحة تحكم راز" eyebrow="مساحة العمل" description={context.roles.map((r) => ROLE_LABELS[r]).join('، ')} label="أقسام مساحة العمل" links={links}>
      <form action={signOut}><button className="button secondary">تسجيل الخروج</button></form>
    </WorkspaceSidebar><div className="workspace-content">{children}</div>
  </main>;
}
