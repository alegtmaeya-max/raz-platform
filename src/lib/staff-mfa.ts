import type { SupabaseClient } from '@supabase/supabase-js';

type MfaClient = Pick<SupabaseClient, 'functions' | 'auth'>;
export type StaffMfaResult = { verified: boolean; codeInvalid: boolean; message: string };
const unavailable = 'تعذر إكمال التحقق الآن. حاول مرة أخرى، أو سجّل الدخول من جديد إذا انتهت الجلسة.';

// This controls feedback and navigation only. Server and SQL guards remain the
// authority for the user's active session, factor, role, and recent MFA.
export async function verifyStaffCode(client: MfaClient, factorId: string, code: string): Promise<StaffMfaResult> {
  try {
    // The broker verifies with Auth and atomically confirms the session in SQL.
    const { data, error } = await client.functions.invoke('staff-mfa-verify', { body: { factorId, code } });
    if (error) {
      let errorCode: unknown;
      const reply = error.context instanceof Response ? error.context : null;
      if (reply) {
        try { errorCode = (await reply.json())?.code; } catch { /* Safe generic feedback below. */ }
      }
      if (errorCode === 'mfa_code_reused') {
        return { verified: false, codeInvalid: false, message: 'استُخدم هذا الرمز من قبل. انتظر ظهور رمز جديد في تطبيق التحقق ثم أدخله.' };
      }
      if (errorCode === 'mfa_factor_confirmation_required') {
        return { verified: false, codeInvalid: false, message: 'تحقق بالعامل المعتمد أولًا لإضافة عامل جديد. إذا فقدت جميع عوامل التحقق، تواصل مع مسؤول المنصة لاستعادة الوصول.' };
      }
      if (reply?.status === 429 || errorCode === 'over_request_rate_limit') {
        return { verified: false, codeInvalid: false, message: 'وصلت إلى حد المحاولات. انتظر قليلًا ثم جرّب رمزًا جديدًا.' };
      }
      if (errorCode === 'mfa_challenge_expired') {
        return { verified: false, codeInvalid: false, message: 'انتهت مهلة طلب التحقق. أعد المحاولة باستخدام الرمز الحالي في تطبيق التحقق.' };
      }
      if (errorCode === 'mfa_verification_failed') {
        return { verified: false, codeInvalid: true, message: 'الرمز غير صحيح أو انتهت صلاحيته. أدخل رمزًا جديدًا من تطبيق التحقق.' };
      }
      // A verification hook can reject a correct code and invalidate sessions.
      // Do not label that policy rejection as a mistyped code or retry silently.
      if (errorCode === 'mfa_verification_rejected') {
        return { verified: false, codeInvalid: false, message: 'تعذر اعتماد التحقق. سجّل الدخول من جديد، وتواصل مع مسؤول المنصة إذا استمرت المشكلة.' };
      }
      return { verified: false, codeInvalid: false, message: unavailable };
    }
    if (!data?.access_token || !data.refresh_token || !data.user?.id) {
      return { verified: false, codeInvalid: false, message: unavailable };
    }
    const saved = await client.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
    if (saved.error || !saved.data.session || saved.data.user?.id !== data.user.id) {
      return { verified: false, codeInvalid: false, message: unavailable };
    }
    return { verified: true, codeInvalid: false, message: 'تم التحقق. جارٍ فتح لوحة الإدارة…' };
  } catch {
    return { verified: false, codeInvalid: false, message: 'تعذر الاتصال بخدمة التحقق. تحقق من اتصالك ثم أعد المحاولة.' };
  }
}
