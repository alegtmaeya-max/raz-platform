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

type HubLink = { href: string; label: string };
export type SettingsHubLink = HubLink & { description: string; group: 'center' | 'team' };

/**
 * The report pages a person may open, in tab order: «تقارير» is one sidebar entry and these are its tabs. Each keeps its own permission,
 * so the tabs, the sidebar entry and the pages themselves can never disagree about who sees what.
 */
export function reportLinks(context: NavContext, product: boolean): HubLink[] {
  const can = (key: Permission) => hasPermission(context, key);
  return [
    ...(can('training.manage') ? [{ href: '/admin/reports/trainers', label: 'المدربون' }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/reports/learners', label: 'المتدربون' }] : []),
    ...(can('audit.view') ? [{ href: '/admin/audit', label: 'سجل الإجراءات' }] : []),
  ];
}

/** The pages the «الإعدادات» hub opens. The old routes are unchanged; only the way to reach them is one door. */
export function settingsLinks(context: NavContext, product: boolean): SettingsHubLink[] {
  const can = (key: Permission) => hasPermission(context, key);
  return [
    ...(can('settings.manage') ? [{ href: '/admin/organization', label: 'بيانات الجهة', description: 'اسم الجهة وبيانات التواصل التي تظهر في الموقع والشهادات والرسائل.', group: 'center' as const }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/operations', label: 'إعدادات التسجيل', description: 'فتح التسجيل وإغلاقه وسياسة الانسحاب وما يظهر للمتدرب عند التسجيل.', group: 'center' as const }] : []),
    ...(can('legal.manage') ? [{ href: '/admin/about', label: 'المحتوى التعريفي', description: 'ملفات PDF التعريفية والأدلة والسياسات التي يقرؤها الزوار في الموقع.', group: 'center' as const }] : []),
    ...(can('legal.manage') ? [{ href: '/admin/legal', label: 'النصوص القانونية', description: 'سياسة الخصوصية وشروط الاستخدام: التحرير والنشر والإصدارات.', group: 'center' as const }] : []),
    ...(can('users.view') ? [{ href: '/admin/users', label: 'المستخدمون', description: 'حسابات فريق العمل والمدربين والمتدربين: البحث والتفعيل والتعطيل وإنشاء الحسابات.', group: 'team' as const }] : []),
    ...(can('roles.manage') ? [{ href: '/admin/roles', label: 'الأدوار والصلاحيات', description: 'ماذا يستطيع كل دور، وإنشاء أدوار مخصصة.', group: 'team' as const }] : []),
  ];
}

/** The two pages of «الفريق والأدوار»: who has an account and what each role may do. Tabs on both pages; each keeps its own permission. */
export function teamLinks(context: NavContext): HubLink[] {
  const can = (key: Permission) => hasPermission(context, key);
  return [
    ...(can('users.view') ? [{ href: '/admin/users', label: 'الفريق والحسابات' }] : []),
    ...(can('roles.manage') ? [{ href: '/admin/roles', label: 'الأدوار والصلاحيات' }] : []),
  ];
}

/** The learners list and its progress report are two views of the same people: tabs on the list link to both. Same permission as the list. */
export function learnerViewLinks(context: NavContext, product: boolean): HubLink[] {
  return hasPermission(context, 'registrations.manage') && product
    ? [{ href: '/admin/learners', label: 'قائمة المتدربين' }, { href: '/admin/reports/learners', label: 'تقرير التقدّم' }]
    : [];
}

/** One person, two pages: their progress and enrolments (registrations) and their account and role (users). `trainee` is false for a staff-only account, who has no learner page. */
export function personLinks(context: NavContext, product: boolean, id: string, trainee = true): HubLink[] {
  const can = (key: Permission) => hasPermission(context, key);
  return [
    ...(can('registrations.manage') && product && trainee ? [{ href: `/admin/learners/${id}`, label: 'التقدّم والتسجيلات' }] : []),
    ...(can('users.view') ? [{ href: `/admin/users/${id}`, label: 'الحساب والدور' }] : []),
  ];
}

/** The trainers' details (profiles, approvals) and how they perform are two views of the same people. */
export function trainerViewLinks(context: NavContext): HubLink[] {
  return hasPermission(context, 'training.manage')
    ? [{ href: '/admin/training/trainers', label: 'ملفات المدربين' }, { href: '/admin/reports/trainers', label: 'أداء المدربين' }]
    : [];
}

/** Where /admin/reports goes: the first tab this person may open, or null when they may open none. */
export function firstReportHref(context: NavContext, product: boolean): string | null {
  return reportLinks(context, product)[0]?.href ?? null;
}

/** Settings pages that sit inside the hub: the sidebar entry stays highlighted on them and each shows a link back to the hub. */
export const SETTINGS_PAGES: ReadonlyArray<{ href: string; match: 'exact' | 'section' }> = [
  { href: '/admin/organization', match: 'exact' }, { href: '/admin/operations', match: 'exact' }, { href: '/admin/about', match: 'section' }, { href: '/admin/legal', match: 'section' },
  { href: '/admin/users', match: 'section' }, { href: '/admin/roles', match: 'section' }, { href: '/admin/accounts', match: 'exact' },
];

/** The pages inside «الدورات»: shown under it in the sidebar while the person is in the section. The offering pages belong to «الدورات». */
const TRAINING_PAGES: NonNullable<WorkspaceNavItem['children']> = [
  { href: '/admin/training', label: 'نظرة عامة', match: 'exact' },
  { href: '/admin/training/courses', label: 'قائمة الدورات', match: 'section', also: [{ href: '/admin/training/offerings', match: 'section' }] },
  { href: '/admin/training/trainers', label: 'المدربون', match: 'section' },
  { href: '/admin/training/categories', label: 'التصنيفات', match: 'section' },
];

export function staffNavLinks(context: NavContext, product: boolean, enrollments = 0): WorkspaceNavItem[] {
  const can = (key: Permission) => hasPermission(context, key);
  const operations = 'operations' as const, center = 'center' as const;
  const reports = reportLinks(context, product), settings = settingsLinks(context, product);
  return [
    { href: '/admin', label: 'اليوم', icon: 'home' },
    // The trainer workspace is a different job, so it sits on its own at the top for people who hold both roles.
    ...(can('trainer.portal') ? [{ href: '/trainer', label: 'دفعاتي كمدرب', match: 'section' as const, icon: 'trainer' as const }] : []),
    ...(can('training.manage') ? [{ href: '/admin/training', label: 'الدورات', match: 'section' as const, icon: 'courses' as const, section: operations, children: TRAINING_PAGES }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/enrollments', label: 'التسجيل والدفعات', match: 'section' as const, icon: 'calendar' as const, section: operations }] : []),
    ...(can('registrations.manage') && product ? [{ href: '/admin/learners', label: 'المتدربون', match: 'section' as const, icon: 'learner' as const, section: operations }] : []),
    ...(can('certificates.issue') && product ? [{ href: '/admin/certificates', label: 'الشهادات', match: 'section' as const, icon: 'certificate' as const, section: operations }] : []),
    ...(can('support.reply') && product ? [{ href: '/admin/support', label: 'الدعم', match: 'section' as const, icon: 'support' as const, section: operations }] : []),
    // «التقارير» and «الإعدادات» are one door each; the pages behind them keep their routes and permissions.
    ...(reports.length ? [{ href: '/admin/reports', label: 'التقارير', match: 'section' as const, icon: 'reports' as const, section: center,
      also: reports.filter((link) => !link.href.startsWith('/admin/reports')).map((link) => ({ href: link.href, match: 'section' as const })) }] : []),
    ...(settings.length ? [{ href: '/admin/settings', label: 'الإعدادات', match: 'section' as const, icon: 'settings' as const, section: center,
      also: SETTINGS_PAGES.map((page) => ({ href: page.href, match: page.match })) }] : []),
    PROFILE_LINK,
    { href: '/admin/security', label: 'أمان الحساب', icon: 'security', group: 'account' },
    ...(showLearnerSection(context.roles, enrollments) ? [{ href: '/my-courses', label: 'دوراتي كمتدرب', match: 'section' as const, icon: 'learner' as const, group: 'account' as const }] : []),
    { href: '/', label: 'عرض الموقع', icon: 'site', group: 'account' },
  ];
}

export function trainerNavLinks(enrollments = 0): WorkspaceNavItem[] {
  return [
    { href: '/trainer', label: 'دفعاتي', match: 'section', icon: 'trainer' },
    { href: '/admin', label: 'اليوم', icon: 'home' },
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
