export const CERTIFICATE_CODE_PATTERN = /^[A-F0-9]{32}$/;

export type CertificateEligibility = {
  enrollment_id: string; enrollment_status: string; offering_ended: boolean;
  attendance_threshold_bps: number | null; session_count: number; recorded_sessions: number; stale_sessions: number;
  scheduled_seconds: number; attended_seconds: number; meets_attendance: boolean; eligible: boolean;
};
export type CertificateSummary = { id: string; status: 'issued' | 'revoked'; verification_code: string; issued_at: string; revoked_at: string | null; revoke_reason?: string | null };
export type CertificateCandidate = { enrollment_id: string; full_name: string; eligibility: CertificateEligibility; certificates: CertificateSummary[] };
export type CertificateSnapshot = {
  learner_name: string; course_title: string; course_slug: string; offering_starts_at: string; offering_ends_at: string;
  delivery_mode: string; completion_requirements: string | null;
};
export type LearnerCertificate = CertificateSummary & { snapshot: CertificateSnapshot };
export type PublicVerification = { status: 'issued' | 'revoked'; learner_name: string; course_title: string; offering_ends_at: string; issued_at: string; revoked_at: string | null };

/** Accepts a code typed or pasted with spaces/dashes; returns the canonical form or null. */
export function normalizeCertificateCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 80) return null;
  const clean = input.replace(/[\s-]/g, '').toUpperCase();
  return CERTIFICATE_CODE_PATTERN.test(clean) ? clean : null;
}

/** Groups the 32-character code for reading aloud and printing: 8 groups of 4. */
export function formatCertificateCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code;
}

/** Display percentage only; eligibility is always decided by the database from raw seconds. */
export function attendancePercent(attended: number, scheduled: number): string {
  if (!(scheduled > 0) || !(attended >= 0)) return '—';
  return `${Math.floor((attended * 1000) / scheduled) / 10}٪`;
}

export function isCandidateList(value: unknown): value is CertificateCandidate[] {
  return Array.isArray(value) && value.every((row) => row && typeof row === 'object'
    && typeof (row as CertificateCandidate).enrollment_id === 'string'
    && typeof (row as CertificateCandidate).eligibility === 'object'
    && Array.isArray((row as CertificateCandidate).certificates));
}
