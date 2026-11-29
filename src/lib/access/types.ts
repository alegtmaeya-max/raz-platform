import { type Permission, isPermission } from './permissions';
export const STAFF_ROLES = ['system_admin', 'training_admin', 'trainer', 'finance', 'support'] as const;
export type StaffRole = typeof STAFF_ROLES[number];
export const ROLE_LABELS: Record<StaffRole, string> = {
  system_admin: 'مدير النظام', training_admin: 'يدير الدورات', trainer: 'مدرب', finance: 'المالية', support: 'يرد على المتدربين',
};
/** Plain-language description of what each role can do, shown when granting it. */
export const ROLE_DESCRIPTIONS: Record<StaffRole, string> = {
  system_admin: 'يضيف أعضاء الفريق ويحدد صلاحياتهم، ويراجع سجل الإجراءات.',
  training_admin: 'يضيف الدورات ومواعيدها وينشرها، ويتابع المتدربين والحضور والواجبات والشهادات.',
  trainer: 'يرى المواعيد المسندة إليه فقط: يسجل الحضور ويصحح الواجبات.',
  finance: 'متابعة العمليات المالية عند تفعيل الدفع الإلكتروني.',
  support: 'يرد على رسائل المتدربين في صندوق الدعم فقط.',
};
export type AccessContext = {
  user_id: string; status: 'active' | 'disabled'; session_valid: boolean;
  /** Names of the active roles held (system roles or roles created in /admin/roles). */
  roles: string[]; role_labels: Record<string, string>;
  /** Effective permissions; a system administrator has every key. */
  permissions: string[];
  aal: string; staff_verified: boolean; mfa_recent: boolean;
  /** Set after an administrator gave a temporary password: nothing else is allowed until it is changed. */
  must_change_password?: boolean;
};
/** Display name of a held role: the label stored with the role, else the built-in label, else the name. */
export function roleLabel(context: Pick<AccessContext, 'role_labels'>, role: string): string {
  return context.role_labels[role] ?? (isStaffRole(role) ? ROLE_LABELS[role] : role);
}
export type ActionResult = { error?: string; message?: string; mfa?: boolean };
export function isDefinitivelyInvalidSession(error: { name?: string; code?: string } | null): boolean {
  return Boolean(error && (error.name === 'AuthSessionMissingError' || error.code === 'bad_jwt' || error.code === 'user_not_found'));
}
/** System administrators pass every role check (owner decision 2026-11-29); mirrors private.has_staff_role in the database. */
export function hasStaffRole(context: Pick<AccessContext, 'roles'>, role: StaffRole): boolean {
  return context.roles.includes('system_admin') || context.roles.includes(role);
}
/** Mirrors private.has_permission; the server list already contains every key for a system administrator. */
export function hasPermission(context: Pick<AccessContext, 'permissions' | 'roles'>, key: Permission): boolean {
  return context.roles.includes('system_admin') || context.permissions.includes(key);
}
export function isStaffRole(value: string): value is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(value);
}
export function parseAccessContext(value: unknown): AccessContext | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.user_id !== 'string' || !v.user_id || !['active', 'disabled'].includes(String(v.status))
    || typeof v.session_valid !== 'boolean' || typeof v.staff_verified !== 'boolean'
    || typeof v.mfa_recent !== 'boolean' || typeof v.aal !== 'string'
    || !Array.isArray(v.roles) || !v.roles.every((r) => typeof r === 'string' && /^[a-z][a-z0-9_]{2,40}$/.test(r))) return null;
  const permissions = Array.isArray(v.permissions) ? v.permissions.filter((p): p is string => typeof p === 'string') : [];
  const labels = v.role_labels && typeof v.role_labels === 'object' && !Array.isArray(v.role_labels) ? v.role_labels as Record<string, unknown> : {};
  const role_labels = Object.fromEntries(Object.entries(labels).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  const must_change_password = v.must_change_password === true;
  return { ...(v as unknown as AccessContext), permissions, role_labels, must_change_password };
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const ROLE_NAME_PATTERN = /^[a-z][a-z0-9_]{2,40}$/;
/** Granting or revoking a role takes an optional note (3-500 characters); the audit entry is written either way. */
export function validRoleChangeInput(form: FormData) {
  const userId = form.get('user_id'); const note = form.get('reason'); const role = form.get('role');
  if (typeof userId !== 'string' || !UUID_RE.test(userId) || typeof role !== 'string' || !ROLE_NAME_PATTERN.test(role)) return null;
  const clean = typeof note === 'string' ? note.trim() : '';
  if (clean && (clean.length < 3 || clean.length > 500)) return null;
  return { userId, role, note: clean || null };
}
export type ExitPortal = 'learner' | 'staff';
export function accountExitPath(context: Pick<AccessContext, 'roles'> | null, portal?: ExitPortal): '/access' | '/staff/access' {
  if (portal === 'staff') return '/staff/access';
  if (portal === 'learner') return '/access';
  return context?.roles.length ? '/staff/access' : '/access';
}
export type AccessDecision = 'allow' | 'login' | 'disabled' | 'forbidden' | 'mfa' | 'reauth';
export function staffAccessDecision(context: AccessContext | null, requirement?: StaffRole | Permission, recent = false): AccessDecision {
  if (!context) return 'login';
  if (context.status !== 'active') return 'disabled';
  if (!context.session_valid) return 'login';
  if (!context.roles.length) return 'forbidden';
  // Email and password only (owner decision 2026-11-15); staff_verified = active session + confirmed work email.
  if (!context.staff_verified) return 'forbidden';
  if (requirement && !(isPermission(requirement) ? hasPermission(context, requirement) : hasStaffRole(context, requirement as StaffRole))) return 'forbidden';
  if (recent && !context.mfa_recent) return 'reauth';
  return 'allow';
}
export function validChangeInput(form: FormData) {
  const userId = form.get('user_id'); const reason = form.get('reason');
  if (typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)
    || typeof reason !== 'string' || reason.trim().length < 8 || reason.trim().length > 500) return null;
  return { userId, reason: reason.trim() };
}
