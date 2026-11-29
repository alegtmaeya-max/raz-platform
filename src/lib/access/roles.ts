import { ROLE_NAME_PATTERN } from './types';
import { isPermission } from './permissions';

export type RoleSummary = {
  name: string; label: string; description: string; is_system: boolean; active: boolean; version: number;
  permissions: string[]; holders: number;
};
export function parseRoles(value: unknown): RoleSummary[] | null {
  if (!Array.isArray(value)) return null;
  const roles: RoleSummary[] = [];
  for (const row of value) {
    if (!row || typeof row !== 'object') return null;
    const r = row as Record<string, unknown>;
    if (typeof r.name !== 'string' || !ROLE_NAME_PATTERN.test(r.name) || typeof r.label !== 'string' || typeof r.description !== 'string'
      || typeof r.is_system !== 'boolean' || typeof r.active !== 'boolean' || typeof r.version !== 'number'
      || !Array.isArray(r.permissions) || typeof r.holders !== 'number') return null;
    roles.push({ name: r.name, label: r.label, description: r.description, is_system: r.is_system, active: r.active,
      version: r.version, permissions: r.permissions.filter((p): p is string => typeof p === 'string'), holders: r.holders });
  }
  return roles;
}

export type RoleFormInput = { name: string | null; label: string; description: string; permissions: string[]; active: boolean; version: number | null };
/** Validates the role editor form; unknown permission keys are rejected here and again by the database. */
export function parseRoleForm(form: FormData): RoleFormInput | { error: string } {
  const text = (key: string) => typeof form.get(key) === 'string' ? String(form.get(key)).trim() : '';
  const name = text('name') || null;
  if (name && !ROLE_NAME_PATTERN.test(name)) return { error: 'تعذر تحديد الدور. حدّث الصفحة وحاول مجددًا.' };
  const label = text('label'), description = text('description');
  if (label.length < 2 || label.length > 60) return { error: 'اكتب اسمًا للدور من حرفين إلى ٦٠ حرفًا.' };
  if (description.length > 300) return { error: 'وصف الدور لا يتجاوز ٣٠٠ حرف.' };
  const permissions = [...new Set(form.getAll('permission').filter((p): p is string => typeof p === 'string'))];
  if (!permissions.every(isPermission)) return { error: 'صلاحية غير معروفة. حدّث الصفحة وحاول مجددًا.' };
  const version = name ? Number(text('version')) : null;
  if (name && (!Number.isInteger(version) || (version as number) < 1)) return { error: 'تعذر تحديد نسخة الدور. حدّث الصفحة وحاول مجددًا.' };
  return { name, label, description, permissions, active: name ? form.get('active') === 'on' : true, version };
}
export function roleSaveFailure(error: { code?: string; message?: string } | null): string {
  if (error?.code === '40001') return 'عدّل شخص آخر هذا الدور. حدّث الصفحة وراجع التغيير ثم أعد المحاولة.';
  if (error?.code === '23505') return 'يوجد دور بهذا الاسم. اختر اسمًا مختلفًا.';
  if (error?.code === '42501' && /hold/i.test(error.message ?? '')) return 'لا يمكنك منح صلاحية لا تملكها أنت.';
  if (error?.code === '42501') return 'انتهت صلاحية جلستك أو لا تملك صلاحية هذا الإجراء. سجّل الدخول مجددًا ثم أعد المحاولة.';
  if (error?.code === '23514') return 'دور مدير النظام والأدوار الأساسية لا تُعطَّل.';
  return 'لم يُحفظ الدور. حدّث الصفحة وراجع البيانات ثم أعد المحاولة.';
}
