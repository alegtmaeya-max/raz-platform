import { csvCell } from '@/lib/admin-users/input';
import type { StoredTemplate } from '@/lib/product/certificate-template';
import type { RuleInForce } from '@/lib/product/certificate-rules';
import { UUID_PATTERN } from '@/lib/training/validation';

export const CERTIFICATE_STATUSES = ['all', 'issued', 'revoked'] as const;
export type CertificateStatusFilter = typeof CERTIFICATE_STATUSES[number];
export const CERTIFICATE_PAGE_SIZE = 25;
export const OFFERING_PAGE_SIZE = 20;

export type CertificateSearch = { q: string; course: string; offering: string; status: CertificateStatusFilter; from: string; to: string; page: number };
type Raw = Record<string, string | string[] | undefined>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Reads the list filters from the URL. Anything malformed falls back to "no filter" so a bad link still opens the page. */
export function parseCertificateSearch(raw: Raw): CertificateSearch {
  const one = (k: string) => { const v = raw[k]; return typeof v === 'string' ? v : Array.isArray(v) ? v[0] ?? '' : ''; };
  const status = CERTIFICATE_STATUSES.find((s) => s === one('status')) ?? 'all';
  const course = UUID_PATTERN.test(one('course')) ? one('course') : '';
  const offering = UUID_PATTERN.test(one('offering')) ? one('offering') : '';
  let from = validDate(one('from')) ? one('from') : '', to = validDate(one('to')) ? one('to') : '';
  if (from && to && from > to) { from = ''; to = ''; }
  const page = /^\d{1,6}$/.test(one('page')) ? Math.max(1, Number(one('page'))) : 1;
  return { q: one('q').trim().slice(0, 160), course, offering, status, from, to, page };
}

export function certificateSearchHref(search: Partial<CertificateSearch>, base = '/admin/certificates'): string {
  const p = new URLSearchParams();
  if (search.q) p.set('q', search.q);
  if (search.course) p.set('course', search.course);
  if (search.offering) p.set('offering', search.offering);
  if (search.status && search.status !== 'all') p.set('status', search.status);
  if (search.from) p.set('from', search.from);
  if (search.to) p.set('to', search.to);
  if (search.page && search.page > 1) p.set('page', String(search.page));
  const query = p.toString();
  return query ? `${base}?${query}` : base;
}

export type CertificateRow = {
  id: string; status: 'issued' | 'revoked'; certificate_number: string | null; verification_code: string; issued_at: string; revoked_at: string | null;
  learner_name: string; email: string | null; course_title: string; offering_id: string; course_id: string; starts_at: string; ends_at: string;
};
export type CertificateList = { rows: CertificateRow[]; total: number; issued: number; revoked: number; page: number; page_size: number };
export type CertificateFilters = { courses: Array<{ id: string; title: string }>; offerings: Array<{ id: string; course_id: string; starts_at: string; ends_at: string }> };
export type OfferingOverview = { id: string; course_title: string; starts_at: string; ends_at: string; ended: boolean; enrolled: number; issued: number; ready: number };
export type OfferingOverviewList = { rows: OfferingOverview[]; total: number; page: number; page_size: number };
export type OfferingInfo = { id: string; course_title: string; starts_at: string; ends_at: string; ended: boolean; status: string; rule?: RuleInForce; issued?: number };
export type CertificateDetail = {
  certificate: {
    id: string; status: 'issued' | 'revoked'; certificate_number: string | null; verification_code: string; issued_at: string; revoked_at: string | null;
    issue_reason: string | null; revoke_reason: string | null; issued_by_name: string | null; revoked_by_name: string | null;
    snapshot: { learner_name: string; course_title: string; course_slug: string; offering_starts_at: string; offering_ends_at: string; delivery_mode: string; completion_requirements: string | null; hours?: number | null; template?: StoredTemplate | null };
    eligibility: { attended_seconds?: number; scheduled_seconds?: number; attendance_threshold_bps?: number | null } | null;
  };
  learner: { user_id: string; full_name: string; email: string | null };
  offering: { id: string; course_id: string; course_title: string; starts_at: string; ends_at: string };
  history: Array<{ action: string; created_at: string; reason: string | null; actor_name: string | null }>;
};
export type BulkIssueResult = { issued: number; skipped_self: number; failed: number; more: boolean };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isCertificateList = (v: unknown): v is CertificateList => isRecord(v) && Array.isArray(v.rows) && typeof v.total === 'number' && typeof v.page === 'number' && typeof v.page_size === 'number';
export const isCertificateFilters = (v: unknown): v is CertificateFilters => isRecord(v) && Array.isArray(v.courses) && Array.isArray(v.offerings);
export const isOfferingOverviewList = (v: unknown): v is OfferingOverviewList => isRecord(v) && Array.isArray(v.rows) && typeof v.total === 'number' && typeof v.page === 'number' && typeof v.page_size === 'number';
export const isOfferingInfo = (v: unknown): v is OfferingInfo => isRecord(v) && typeof v.id === 'string' && typeof v.course_title === 'string';
export const isCertificateDetail = (v: unknown): v is CertificateDetail => isRecord(v) && isRecord(v.certificate) && isRecord(v.learner) && isRecord(v.offering) && Array.isArray(v.history);
export const isBulkIssueResult = (v: unknown): v is BulkIssueResult => isRecord(v) && typeof v.issued === 'number' && typeof v.skipped_self === 'number' && typeof v.failed === 'number';

export const HISTORY_LABELS: Record<string, string> = {
  'certificate.issued': 'صدرت الشهادة', 'certificate.revoked': 'أُلغيت الشهادة', 'certificate.resent': 'أُعيد إرسال إشعار الشهادة',
};

/** Certificate log as CSV, same cell rules as the trainee export (formula-looking text gets a leading apostrophe). */
export function certificatesCsv(rows: Array<Record<string, unknown>>): string {
  const header = ['رقم الشهادة', 'رمز التحقق', 'المتدرب', 'البريد الإلكتروني', 'الدورة', 'بداية الدفعة', 'نهاية الدفعة', 'الحالة', 'تاريخ الإصدار', 'تاريخ الإلغاء'];
  const lines = [header, ...rows.map((r) => [r.certificate_number, r.verification_code, r.learner_name, r.email, r.course_title, r.starts_at, r.ends_at,
    r.status === 'issued' ? 'سارية' : 'ملغاة', r.issued_at, r.revoked_at])];
  return '﻿' + lines.map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
