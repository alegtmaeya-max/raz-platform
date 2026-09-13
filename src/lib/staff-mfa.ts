import type { SupabaseClient } from '@supabase/supabase-js';

type Mfa = Pick<SupabaseClient['auth']['mfa'], 'challengeAndVerify'>;
export type StaffMfaResult = { verified: boolean; codeInvalid: boolean; message: string };
const unavailable = 'تعذر إكمال التحقق الآن. حاول مرة أخرى، أو سجّل الدخول من جديد إذا انتهت الجلسة.';

// This controls feedback and navigation only. Server and SQL guards remain the
// authority for the user's active session, factor, role, and recent MFA.
export async function verifyStaffCode(mfa: Mfa, factorId: string, code: string): Promise<StaffMfaResult> {
  try {
    // Every deliberate attempt gets a new challenge, including after expiry.
    const { data, error } = await mfa.challengeAndVerify({ factorId, code });
    if (error) {
      if (error.status === 429 || error.code === 'over_request_rate_limit') {
        return { verified: false, codeInvalid: false, message: 'وصلت إلى حد المحاولات. انتظر قليلًا ثم جرّب رمزًا جديدًا.' };
      }
      if (error.code === 'mfa_challenge_expired') {
        return { verified: false, codeInvalid: false, message: 'انتهت مهلة طلب التحقق. أعد المحاولة باستخدام الرمز الحالي في تطبيق التحقق.' };
      }
      if (error.code === 'mfa_verification_failed') {
        return { verified: false, codeInvalid: true, message: 'الرمز غير صحيح أو انتهت صلاحيته. أدخل رمزًا جديدًا من تطبيق التحقق.' };
      }
      // A verification hook can reject a correct code and invalidate sessions.
      // Do not label that policy rejection as a mistyped code or retry silently.
      if (error.code === 'mfa_verification_rejected') {
        return { verified: false, codeInvalid: false, message: 'تعذر اعتماد التحقق. سجّل الدخول من جديد، وتواصل مع مسؤول المنصة إذا استمرت المشكلة.' };
      }
      return { verified: false, codeInvalid: false, message: unavailable };
    }
    if (!data?.access_token || !data.refresh_token || !data.user?.id) {
      return { verified: false, codeInvalid: false, message: unavailable };
    }
    return { verified: true, codeInvalid: false, message: 'تم التحقق. جارٍ فتح لوحة الإدارة…' };
  } catch {
    return { verified: false, codeInvalid: false, message: 'تعذر الاتصال بخدمة التحقق. تحقق من اتصالك ثم أعد المحاولة.' };
  }
}
