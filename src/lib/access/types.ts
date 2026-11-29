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
  roles: StaffRole[]; aal: string; staff_verified: boolean; mfa_recent: boolean;
};
export type ActionResult = { error?: string; message?: string; mfa?: boolean };
export function isDefinitivelyInvalidSession(error: { name?: string; code?: string } | null): boolean {
  return Boolean(error && (error.name === 'AuthSessionMissingError' || error.code === 'bad_jwt' || error.code === 'user_not_found'));
}
/** System administrators pass every role check (owner decision 2026-11-29); mirrors private.has_staff_role in the database. */
export function hasStaffRole(context: Pick<AccessContext, 'roles'>, role: StaffRole): boolean {
  return context.roles.includes('system_admin') || context.roles.includes(role);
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
    || !Array.isArray(v.roles) || !v.roles.every((r) => typeof r === 'string' && isStaffRole(r))) return null;
  return v as AccessContext;
}
export type ExitPortal = 'learner' | 'staff';
export function accountExitPath(context: Pick<AccessContext, 'roles'> | null, portal?: ExitPortal): '/access' | '/staff/access' {
  if (portal === 'staff') return '/staff/access';
  if (portal === 'learner') return '/access';
  return context?.roles.length ? '/staff/access' : '/access';
}
export type AccessDecision = 'allow' | 'login' | 'disabled' | 'forbidden' | 'mfa' | 'reauth';
export function staffAccessDecision(context: AccessContext | null, role?: StaffRole, recent = false): AccessDecision {
  if (!context) return 'login';
  if (context.status !== 'active') return 'disabled';
  if (!context.session_valid) return 'login';
  if (!context.roles.length) return 'forbidden';
  // Email and password only (owner decision 2026-11-15); staff_verified = active session + confirmed work email.
  if (!context.staff_verified) return 'forbidden';
  if (role && !hasStaffRole(context, role)) return 'forbidden';
  if (recent && !context.mfa_recent) return 'reauth';
  return 'allow';
}
export function validChangeInput(form: FormData) {
  const userId = form.get('user_id'); const reason = form.get('reason');
  if (typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)
    || typeof reason !== 'string' || reason.trim().length < 8 || reason.trim().length > 500) return null;
  return { userId, reason: reason.trim() };
}
