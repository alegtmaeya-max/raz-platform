import type { StoredTemplate } from './certificate-template';
import type { RuleInForce } from './certificate-rules';
/** Current codes: 12 characters of Crockford Base32 (no I, L, O, U), 60 random bits, printed XXXX-XXXX-XXXX. */
export const CERTIFICATE_SHORT_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{12}$/;
/** Codes issued before the short format: 32 hex characters. They stay valid for verification. */
export const CERTIFICATE_LEGACY_CODE_PATTERN = /^[A-F0-9]{32}$/;

export type CertificateEligibility = {
  enrollment_id: string; enrollment_status: string; offering_ended: boolean;
  attendance_threshold_bps: number | null; session_count: number; recorded_sessions: number; stale_sessions: number;
  scheduled_seconds: number; attended_seconds: number; meets_attendance: boolean; eligible: boolean;
  /** Added with the eligibility rules; absent on certificates issued before them. */
  terms_threshold_bps?: number | null; rule?: RuleInForce;
  assessments_total?: number; assessments_passed?: number; meets_assessments?: boolean;
  assignments_total?: number; assignments_passed?: number; meets_assignments?: boolean;
};
export type CertificateSummary = { id: string; status: 'issued' | 'revoked'; verification_code: string; certificate_number: string | null; issued_at: string; revoked_at: string | null; revoke_reason?: string | null };
export type CertificateCandidate = { enrollment_id: string; full_name: string; eligibility: CertificateEligibility; certificates: CertificateSummary[] };
export type CertificateSnapshot = {
  learner_name: string; course_title: string; course_slug: string; offering_starts_at: string; offering_ends_at: string;
  delivery_mode: string; completion_requirements: string | null; hours?: number | null; template?: StoredTemplate | null;
};
export type LearnerCertificate = CertificateSummary & { snapshot: CertificateSnapshot };
export type PublicVerification = { status: 'issued' | 'revoked'; learner_name: string; course_title: string; offering_ends_at: string; issued_at: string; revoked_at: string | null; certificate_number: string | null };

/**
 * Accepts a code typed or pasted in any case, with spaces or dashes; returns the canonical form or null.
 * Crockford reading rules: O is read as 0, and I or L as 1. (Legacy hex codes contain none of O, I, L.)
 * Must stay identical to private.certificate_normalize_code in the database.
 */
export function normalizeCertificateCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 80) return null;
  const clean = input.replace(/[\s-]/g, '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
  return CERTIFICATE_SHORT_CODE_PATTERN.test(clean) || CERTIFICATE_LEGACY_CODE_PATTERN.test(clean) ? clean : null;
}

/** Groups a code in fours for reading aloud and printing: XXXX-XXXX-XXXX (legacy codes: 8 groups). */
export function formatCertificateCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code;
}

/** Display percentage only; eligibility is always decided by the database from raw seconds. */
export function attendancePercent(attended: number, scheduled: number): string {
  if (!(scheduled > 0) || !(attended >= 0)) return '—';
  return `${Math.floor((attended * 1000) / scheduled) / 10}%`;
}

export function isCandidateList(value: unknown): value is CertificateCandidate[] {
  return Array.isArray(value) && value.every((row) => row && typeof row === 'object'
    && typeof (row as CertificateCandidate).enrollment_id === 'string'
    && typeof (row as CertificateCandidate).eligibility === 'object'
    && Array.isArray((row as CertificateCandidate).certificates));
}
