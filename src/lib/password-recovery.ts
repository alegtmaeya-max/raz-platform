export type Portal = 'staff' | 'learner';

export const RECOVERY_COOLDOWN_MS = 60_000;
// Same wording whether or not the account exists, so the form cannot be used to probe emails.
export const RECOVERY_SENT_MESSAGE = 'إذا كان هذا البريد مسجّلًا لدينا، فسنرسل إليه رابطًا لتعيين كلمة مرور جديدة خلال دقائق. تحقق أيضًا من البريد غير الهام.';

export function portalOf(value: unknown): Portal {
  return value === 'staff' ? 'staff' : 'learner';
}

export function loginPathFor(portal: Portal) {
  return portal === 'staff' ? '/staff/access' : '/access';
}

export function resetRedirectUrl(origin: string, portal: Portal) {
  return `${origin}/reset-password?portal=${portal}`;
}

export function cooldownLeftMs(lastSentAt: number | null, now: number) {
  if (lastSentAt === null) return 0;
  return Math.max(0, RECOVERY_COOLDOWN_MS - (now - lastSentAt));
}

export type RecoveryLink =
  | { kind: 'code'; code: string }
  | { kind: 'token'; tokenHash: string }
  | { kind: 'error' }
  | { kind: 'none' };

// Supabase reports expired or reused links in the query or in the hash fragment.
export function readRecoveryLink(search: string, hash: string): RecoveryLink {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  if (query.get('error') || query.get('error_code') || fragment.get('error') || fragment.get('error_code')) return { kind: 'error' };
  const code = query.get('code');
  if (code && code.length <= 512) return { kind: 'code', code };
  const tokenHash = query.get('token_hash');
  if (tokenHash && query.get('type') === 'recovery' && tokenHash.length <= 512) return { kind: 'token', tokenHash };
  return { kind: 'none' };
}

export function recoveryRequestError(status: number | undefined): string | null {
  // Only errors that do not depend on whether the account exists are shown.
  if (status === 429) return 'تم إرسال طلبات كثيرة. انتظر قليلًا ثم أعد المحاولة.';
  if (status && status >= 500) return 'تعذر إرسال الرابط الآن. حاول لاحقًا.';
  return null;
}

export function resetUpdateError(status: number | undefined, message: string): string {
  if (status === 429) return 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.';
  if (/same|different/i.test(message)) return 'اختر كلمة مرور مختلفة عن كلمتك السابقة.';
  if (/weak|password/i.test(message)) return 'كلمة المرور لا تستوفي متطلبات الأمان. اختر كلمة أقوى.';
  if (/session|jwt|expired|missing/i.test(message)) return 'انتهت صلاحية الرابط. اطلب رابطًا جديدًا.';
  return 'تعذر تغيير كلمة المرور. حاول مجددًا.';
}
