import type { WorkspaceNavItem } from '@/components/workspace-sidebar';
import type { Permission } from './permissions';
import { hasPermission, type AccessContext } from './types';

/**
 * The single source of navigation for the staff workspace sidebars and for the «الصفحات المتاحة لي» list on /account:
 * a page appears in one only if it appears in the other, so the two cannot drift apart.
 */
type NavContext = Pick<AccessContext, 'permissions' | 'roles'>;

/**
 * The one rule for «دوراتي» and «شهاداتي» in the header, the sidebars and the profile page: a person with a staff role sees the learner
 * sections only after enrolling in at least one course; an account without a role is a learner and always sees them.
 */
export function showLearnerSection(roles: readonly string[], enrollments: number): boolean {
  return roles.length === 0 || enrollments > 0;
}

export const PROFILE_LINK: WorkspaceNavItem = { href: '/account', label: 'ملفي الشخصي', icon: 'learner', group: 'account' };

export function staffNavLinks(context: NavContext, product: boolean, enrollments = 0): WorkspaceNavItem[] {
  const can = (key: Permission) => hasPermission(context, key);
  const operations = 'operations' as const, reports = 'reports' as const, settings = 'settings' as const;
  return [
    { href: '/admin', label: 'الرئيسية', icon: 'home' },
    // The trainer workspace is a different job, so it sits on its own at the top for people who hold both roles.
    ...(can('trainer.portal') ? [{ href: '/trainer', label: 'دفعاتي كمدرب', match: 'section' as const, icon: 'trainer' as const }] : []),
    ...(can('training.manage') ? [{ href: '/admin/training', label: 'الدورات', match: 'section' as const, icon: 'courses' as const, section: operations }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/enrollments', label: 'التسجيل والدفعات', match: 'section' as const, icon: 'courses' as const, section: operations }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/learners', label: 'المتدربون', match: 'section' as const, icon: 'learner' as const, section: operations }] : []),
    ...(can('support.reply') && product ? [{ href: '/admin/support', label: 'رسائل المتدربين', match: 'section' as const, icon: 'support' as const, section: operations }] : []),
    ...(can('certificates.issue') && product ? [{ href: '/admin/certificates', label: 'الشهادات', match: 'section' as const, icon: 'courses' as const, section: operations }] : []),
    ...(can('training.manage') ? [{ href: '/admin/reports/trainers', label: 'تقرير المدربين', match: 'section' as const, icon: 'trainer' as const, section: reports }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/reports/learners', label: 'تقرير المتدربين', match: 'section' as const, icon: 'learner' as const, section: reports }] : []),
    ...(can('audit.view') ? [{ href: '/admin/audit', label: 'سجل الإجراءات', icon: 'audit' as const, section: reports }] : []),
    ...(can('settings.manage') ? [{ href: '/admin/organization', label: 'بيانات الجهة', icon: 'settings' as const, section: settings }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/operations', label: 'إعدادات التسجيل', icon: 'settings' as const, section: settings }] : []),
    ...(can('legal.manage') ? [{ href: '/admin/legal', label: 'النصوص القانونية', icon: 'audit' as const, section: settings }] : []),
    ...(can('users.view') ? [{ href: '/admin/users', label: 'المستخدمون', match: 'section' as const, icon: 'team' as const, section: settings }] : []),
    ...(can('roles.manage') ? [{ href: '/admin/roles', label: 'الأدوار والصلاحيات', match: 'section' as const, icon: 'security' as const, section: settings }] : []),
    PROFILE_LINK,
    { href: '/admin/security', label: 'أمان الحساب', icon: 'security', group: 'account' },
    ...(showLearnerSection(context.roles, enrollments) ? [{ href: '/my-courses', label: 'دوراتي كمتدرب', match: 'section' as const, icon: 'learner' as const, group: 'account' as const }] : []),
    { href: '/', label: 'عرض الموقع', icon: 'site', group: 'account' },
  ];
}

export function trainerNavLinks(enrollments = 0): WorkspaceNavItem[] {
  return [
    { href: '/trainer', label: 'دفعاتي', match: 'section', icon: 'trainer' },
    { href: '/admin', label: 'الرئيسية', icon: 'home' },
    PROFILE_LINK,
    { href: '/admin/security', label: 'أمان الحساب', icon: 'security', group: 'account' },
    ...(showLearnerSection(['trainer'], enrollments) ? [{ href: '/my-courses', label: 'دوراتي كمتدرب', match: 'section' as const, icon: 'learner' as const, group: 'account' as const }] : []),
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
export function availablePages(context: NavContext & { staff_verified?: boolean }, product: boolean, enrollments = 0): Array<{ href: string; label: string }> {
  const staff = context.roles.length > 0 && context.staff_verified !== false;
  const links = staff ? staffNavLinks(context, product, enrollments) : learnerNavLinks(product);
  const seen = new Set<string>();
  return links.filter((item) => item.href !== '/account' && item.href !== '/').filter((item) => !seen.has(item.href) && Boolean(seen.add(item.href)))
    .map(({ href, label }) => ({ href, label }));
}
