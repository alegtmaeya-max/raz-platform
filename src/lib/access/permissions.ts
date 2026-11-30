/**
 * Permission list for roles (package 8, 2026-11-29). The database mirrors it in private.permission_catalog
 * (a test compares both) and enforces every key in at least one function; a key with no enforcement point is not offered.
 */
export const PERMISSION_GROUPS = {
  training: 'الدورات والتدريب',
  support: 'الدعم',
  finance: 'المالية',
  admin: 'الإدارة',
} as const;
export type PermissionGroup = keyof typeof PERMISSION_GROUPS;

export const PERMISSIONS = [
  { key: 'training.manage', group: 'training', label: 'إدارة الدورات والدفعات', description: 'إضافة الدورات والمواعيد والجلسات وتعديلها ونشرها وإغلاقها.' },
  { key: 'trainers.assign', group: 'training', label: 'إسناد المدربين', description: 'اختيار المدرب لكل دفعة.' },
  { key: 'registrations.manage', group: 'training', label: 'التسجيل والمتدربون', description: 'كشف المسجلين في الدفعات وإعدادات التسجيل.' },
  { key: 'learning.manage', group: 'training', label: 'الحضور والاختبارات والواجبات', description: 'متابعة التعلّم في كل الدفعات: تسجيل الحضور، الاختبارات، تصحيح الواجبات والتقارير.' },
  { key: 'trainer.portal', group: 'training', label: 'مساحة المدرب', description: 'الدخول إلى مساحة المدرب ورؤية الدفعات المسندة إليه فقط.' },
  { key: 'certificates.issue', group: 'training', label: 'الشهادات', description: 'إصدار الشهادات وإلغاؤها ومتابعة المؤهلين لها.' },
  { key: 'support.reply', group: 'support', label: 'الرد على المتدربين', description: 'قراءة رسائل المتدربين في صندوق الدعم والرد عليها.' },
  { key: 'finance.view', group: 'finance', label: 'المالية', description: 'متابعة العمليات المالية عند تفعيل الدفع الإلكتروني.' },
  { key: 'users.view', group: 'admin', label: 'عرض المستخدمين', description: 'قائمة الحسابات وبياناتها.' },
  { key: 'users.manage', group: 'admin', label: 'إدارة المستخدمين', description: 'تعطيل الحسابات وتفعيلها وإنهاء الجلسات.' },
  { key: 'roles.manage', group: 'admin', label: 'إدارة الأدوار', description: 'إنشاء الأدوار وتعديل صلاحياتها ومنحها وسحبها.' },
  { key: 'audit.view', group: 'admin', label: 'سجل الإجراءات', description: 'مراجعة سجل الإجراءات.' },
  { key: 'settings.manage', group: 'admin', label: 'بيانات الجهة والإشعارات', description: 'بيانات الجهة وصفحة التواصل ومتابعة الإشعارات.' },
  { key: 'legal.manage', group: 'admin', label: 'النصوص النظامية', description: 'تحرير سياسة الخصوصية وشروط الاستخدام ونشرها.' },
] as const satisfies readonly { key: string; group: PermissionGroup; label: string; description: string }[];

export type Permission = typeof PERMISSIONS[number]['key'];
export const PERMISSION_KEYS: readonly Permission[] = PERMISSIONS.map((p) => p.key);
export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (PERMISSION_KEYS as readonly string[]).includes(value);
}
export function permissionLabel(key: string): string {
  return PERMISSIONS.find((p) => p.key === key)?.label ?? key;
}
/** Permissions grouped in display order, for the role editor. */
export function permissionsByGroup() {
  return (Object.keys(PERMISSION_GROUPS) as PermissionGroup[]).map((group) => ({
    group, label: PERMISSION_GROUPS[group], items: PERMISSIONS.filter((p) => p.group === group),
  }));
}
