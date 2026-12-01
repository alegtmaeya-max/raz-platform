import { ROLE_NAME_PATTERN } from '@/lib/access/types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export type Parsed<T> = { value: T } | { error: string };

const clean = (v: FormDataEntryValue | null) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
export function validName(value: string) { return value.length >= 2 && value.length <= 160 && !/[<>]/.test(value); }
export function validEmail(value: string) { return value.length <= 254 && EMAIL_RE.test(value); }

export function parseUserId(form: FormData): string | null {
  const id = form.get('user_id');
  return typeof id === 'string' && UUID_RE.test(id) ? id : null;
}
export function parseCreateForm(form: FormData): Parsed<{ email: string; full_name: string; roles: string[] }> {
  const name = clean(form.get('full_name')), email = clean(form.get('email')).toLowerCase();
  if (!validName(name)) return { error: 'اكتب الاسم الكامل (حرفان على الأقل، دون رموز < >).' };
  if (!validEmail(email)) return { error: 'اكتب بريدًا إلكترونيًا صحيحًا.' };
  const roles = [...new Set(form.getAll('role').filter((r): r is string => typeof r === 'string'))];
  if (roles.length > 10 || !roles.every((r) => ROLE_NAME_PATTERN.test(r))) return { error: 'الأدوار المختارة غير صالحة.' };
  return { value: { email, full_name: name, roles } };
}
export function parseNameForm(form: FormData): Parsed<{ userId: string; name: string }> {
  const userId = parseUserId(form), name = clean(form.get('full_name'));
  if (!userId) return { error: 'الحساب غير صالح.' };
  if (!validName(name)) return { error: 'اكتب الاسم الكامل (حرفان على الأقل، دون رموز < >).' };
  return { value: { userId, name } };
}
export const TRAINER_BIO_MAX = 4000, TRAINER_SPECIALTY_MAX = 300;
export function parseTrainerProfileForm(form: FormData): Parsed<{ userId: string; bio: string; specialty: string; version: number }> {
  const userId = parseUserId(form), version = form.get('expected_version');
  const text = (key: string) => { const v = form.get(key); return typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : ''; };
  const bio = text('bio'), specialty = clean(form.get('specialty'));
  if (!userId || typeof version !== 'string' || !/^\d{1,9}$/.test(version)) return { error: 'الحساب غير صالح. أعد فتح الصفحة.' };
  if (bio.length > TRAINER_BIO_MAX) return { error: `النبذة طويلة؛ الحد الأقصى ${TRAINER_BIO_MAX.toLocaleString('ar-SA')} حرف.` };
  if (specialty.length > TRAINER_SPECIALTY_MAX) return { error: `التخصص طويل؛ الحد الأقصى ${TRAINER_SPECIALTY_MAX.toLocaleString('ar-SA')} حرف.` };
  if (/[<>]/.test(bio + specialty)) return { error: 'لا تستخدم الرموز < >.' };
  return { value: { userId, bio, specialty, version: Number(version) } };
}
export function parseEmailForm(form: FormData): Parsed<{ userId: string; email: string }> {
  const userId = parseUserId(form), email = clean(form.get('email')).toLowerCase();
  if (!userId) return { error: 'الحساب غير صالح.' };
  if (!validEmail(email)) return { error: 'اكتب بريدًا إلكترونيًا صحيحًا.' };
  return { value: { userId, email } };
}
export function parseStatusForm(form: FormData): Parsed<{ userId: string; enabled: boolean; reason: string }> {
  const userId = parseUserId(form), enabled = form.get('enabled'), reason = clean(form.get('reason'));
  if (!userId || (enabled !== 'true' && enabled !== 'false')) return { error: 'الحساب أو الإجراء غير صالح.' };
  if (reason.length < 8 || reason.length > 500) return { error: 'اكتب سببًا من 8 إلى 500 حرف.' };
  return { value: { userId, enabled: enabled === 'true', reason } };
}

export const USER_KINDS = ['all', 'staff', 'trainee', 'trainer'] as const;
export const USER_STATUSES = ['all', 'active', 'disabled'] as const;
export type UserKind = typeof USER_KINDS[number];
export type UserStatus = typeof USER_STATUSES[number];
export type UserSearch = { q: string; kind: UserKind; role: string; status: UserStatus; page: number };
export const USER_PAGE_SIZE = 25;
type Raw = Record<string, string | string[] | undefined>;

export function parseUserSearch(raw: Raw): UserSearch {
  const one = (k: string) => { const v = raw[k]; return typeof v === 'string' ? v : Array.isArray(v) ? v[0] ?? '' : ''; };
  const kind = USER_KINDS.find((k) => k === one('kind')) ?? 'all';
  const status = USER_STATUSES.find((s) => s === one('status')) ?? 'all';
  const role = ROLE_NAME_PATTERN.test(one('role')) ? one('role') : '';
  const page = /^\d{1,6}$/.test(one('page')) ? Math.max(1, Number(one('page'))) : 1;
  return { q: one('q').trim().slice(0, 160), kind, role, status, page };
}
export function userSearchHref(search: Partial<UserSearch>, base = '/admin/users') {
  const p = new URLSearchParams();
  if (search.q) p.set('q', search.q);
  if (search.kind && search.kind !== 'all') p.set('kind', search.kind);
  if (search.role) p.set('role', search.role);
  if (search.status && search.status !== 'all') p.set('status', search.status);
  if (search.page && search.page > 1) p.set('page', String(search.page));
  const query = p.toString();
  return query ? `${base}?${query}` : base;
}

/** One CSV cell. Cells that a spreadsheet would run as a formula get a leading apostrophe. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export function traineesCsv(rows: Array<Record<string, unknown>>): string {
  const header = ['الاسم', 'البريد الإلكتروني', 'الجوال', 'الحالة', 'تاريخ الإنشاء', 'آخر دخول', 'عدد التسجيلات'];
  const lines = [header, ...rows.map((r) => [r.full_name, r.email, r.phone, r.status === 'active' ? 'نشط' : 'معطّل', r.created_at, r.last_sign_in_at, r.enrollments])];
  // The BOM lets Excel read the Arabic text as UTF-8.
  return '﻿' + lines.map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
