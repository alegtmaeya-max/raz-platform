import type { WorkspaceNavItem } from '@/components/workspace-sidebar';
import type { Permission } from './permissions';
import { hasPermission, type AccessContext } from './types';

/**
 * The single source of navigation for the staff workspace sidebars and for the «الصفحات المتاحة لي» list on /account:
 * a page appears in one only if it appears in the other, so the two cannot drift apart.
 */
type NavContext = Pick<AccessContext, 'permissions' | 'roles'>;

export const PROFILE_LINK: WorkspaceNavItem = { href: '/account', label: 'ملفي الشخصي', icon: 'learner', group: 'account' };

export function staffNavLinks(context: NavContext, product: boolean): WorkspaceNavItem[] {
  const can = (key: Permission) => hasPermission(context, key);
  return [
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
    PROFILE_LINK,
    { href: '/admin/security', label: 'أمان الحساب', icon: 'security', group: 'account' },
    { href: '/my-courses', label: 'دوراتي كمتدرب', match: 'section', icon: 'learner', group: 'account' },
    { href: '/', label: 'عرض الموقع', icon: 'site', group: 'account' },
  ];
}

export function trainerNavLinks(): WorkspaceNavItem[] {
  return [
    { href: '/trainer', label: 'دفعاتي', match: 'section', icon: 'trainer' },
    { href: '/admin', label: 'الرئيسية', icon: 'home' },
    PROFILE_LINK,
    { href: '/admin/security', label: 'أمان الحساب', icon: 'security', group: 'account' },
    { href: '/', label: 'عرض الموقع', icon: 'site', group: 'account' },
  ];
}

export function learnerNavLinks(product: boolean): WorkspaceNavItem[] {
  return [
    { href: '/my-courses', label: 'دوراتي', match: 'section', icon: 'learner' },
    ...(product ? [{ href: '/my-courses/certificates', label: 'شهاداتي', match: 'section' as const, icon: 'courses' as const }, { href: '/help', label: 'المساعدة', icon: 'support' as const }] : []),
  ];
}

/** Staff see exactly the staff sidebar (without the profile page itself and the public site link); everyone else sees the learner pages. */
export function availablePages(context: NavContext & { staff_verified?: boolean }, product: boolean): Array<{ href: string; label: string }> {
  const staff = context.roles.length > 0 && context.staff_verified !== false;
  const links = staff ? staffNavLinks(context, product) : learnerNavLinks(product);
  const seen = new Set<string>();
  return links.filter((item) => item.href !== '/account' && item.href !== '/').filter((item) => !seen.has(item.href) && Boolean(seen.add(item.href)))
    .map(({ href, label }) => ({ href, label }));
}
