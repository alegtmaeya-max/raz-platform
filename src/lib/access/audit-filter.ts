/** Grouping and filtering for the audit log page. Pure functions: the page filters the latest rows the database already returned. */
export type AuditGroup = 'exports' | 'certificates' | 'training' | 'learning' | 'accounts' | 'other';

export const AUDIT_GROUP_LABELS: Record<AuditGroup, string> = {
  exports: 'التصدير والطباعة',
  certificates: 'الشهادات',
  training: 'الدورات والدفعات والمدربون',
  learning: 'التعلّم والجلسات',
  accounts: 'الحسابات والصلاحيات',
  other: 'أخرى',
};

export const AUDIT_GROUP_ORDER: AuditGroup[] = ['accounts', 'training', 'learning', 'certificates', 'exports', 'other'];

/** The first match wins, so an export of a learning report counts as an export. */
export function auditGroup(action: string): AuditGroup {
  if (/export|printed/.test(action)) return 'exports';
  if (action.startsWith('certificate.')) return 'certificates';
  if (/^(training|trainer|trainer_profile)\./.test(action)) return 'training';
  if (/^(learning|session|enrollments|learners)\./.test(action)) return 'learning';
  if (/^(roles|users|accounts|account|sessions|profile|audit)\./.test(action)) return 'accounts';
  return 'other';
}

export function isAuditGroup(value: string): value is AuditGroup {
  return value in AUDIT_GROUP_LABELS;
}

/** Calendar day (YYYY-MM-DD) in Makkah time, which is UTC+3 all year. */
export function makkahDay(iso: string): string {
  return new Date(new Date(iso).getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function cleanDay(value: string | undefined): string {
  return value && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? value : '';
}

export function filterAudit<T extends { action: string; created_at: string }>(
  events: T[],
  { text, group, from, to, label }: { text: string; group: AuditGroup | ''; from: string; to: string; label: (event: T) => string },
): T[] {
  const needle = text.toLowerCase();
  return events.filter(event => {
    if (group && auditGroup(event.action) !== group) return false;
    if (from || to) {
      const day = makkahDay(event.created_at);
      if (from && day < from) return false;
      if (to && day > to) return false;
    }
    return !needle || label(event).toLowerCase().includes(needle);
  });
}
