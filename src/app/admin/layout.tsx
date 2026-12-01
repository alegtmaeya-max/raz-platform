import { requireStaff } from '@/lib/access/server';
import { hasPermission, roleLabel } from '@/lib/access/types';
import type { Permission } from '@/lib/access/permissions';
import { productModulesEnabled } from '@/lib/product/config';
import { signOut } from '@/lib/access/actions';
import { WorkspaceSidebar, type WorkspaceNavItem } from '@/components/workspace-sidebar';
import './workspace.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة فريق راز' };
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { context } = await requireStaff();
  const can = (key: Permission) => hasPermission(context, key);
  const product = productModulesEnabled();
  const links: WorkspaceNavItem[] = [
    { href: '/admin', label: 'الرئيسية', icon: 'home' },
    ...(can('training.manage') ? [{ href: '/admin/training', label: 'الدورات والمواعيد', match: 'section' as const, icon: 'courses' as const }] : []),
    ...(can('certificates.issue') && product ? [{ href: '/admin/certificates', label: 'الشهادات', match: 'section' as const, icon: 'courses' as const }] : []),
    ...(can('support.reply') && product ? [{ href: '/admin/support', label: 'رسائل المتدربين', match: 'section' as const, icon: 'support' as const }] : []),
    ...(can('trainer.portal') ? [{ href: '/trainer', label: 'دفعاتي كمدرب', match: 'section' as const, icon: 'trainer' as const }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/operations', label: 'إعدادات التسجيل', icon: 'settings' as const }] : []),
    ...(can('settings.manage') ? [{ href: '/admin/organization', label: 'بيانات الجهة', icon: 'settings' as const }] : []),
    ...(can('legal.manage') ? [{ href: '/admin/legal', label: 'النصوص القانونية', icon: 'audit' as const }] : []),
    ...(can('users.view') ? [{ href: '/admin/users', label: 'المستخدمون', match: 'section' as const, icon: 'team' as const }] : []),
    ...(can('roles.manage') ? [{ href: '/admin/roles', label: 'الأدوار والصلاحيات', icon: 'security' as const }] : []),
    ...(can('audit.view') ? [{ href: '/admin/audit', label: 'سجل الإجراءات', icon: 'audit' as const }] : []),
    { href: '/admin/security', label: 'أمان الحساب', icon: 'security', group: 'account' },
    { href: '/my-courses', label: 'دوراتي كمتدرب', match: 'section', icon: 'learner', group: 'account' },
    { href: '/', label: 'عرض الموقع', icon: 'site', group: 'account' },
  ];
  return <main id="main" tabIndex={-1} className="workspace">
    <WorkspaceSidebar title="لوحة تحكم راز" eyebrow="مساحة العمل" description={context.roles.map((r) => roleLabel(context, r)).join('، ')} label="أقسام مساحة العمل" links={links}>
      <form action={signOut}><button className="button secondary">تسجيل الخروج</button></form>
    </WorkspaceSidebar><div className="workspace-content">{children}</div>
  </main>;
}
