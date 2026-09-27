import type { SupabaseClient } from '@supabase/supabase-js';

type PhoneAuth = Pick<SupabaseClient['auth'], 'signInWithOtp' | 'verifyOtp'>;
type AuthFailure = { status?: number; code?: string; name?: string };

const requestAccepted = 'إذا كان الرقم مرتبطًا بتسجيل قائم، فسيصلك رمز التحقق.';
const limited = 'وصلت إلى حد المحاولات. انتظر قليلًا ثم حاول مجددًا.';
const unavailable = 'تعذر الاتصال بخدمة الدخول. حاول مرة أخرى لاحقًا.';
const maskedRequestFailures = new Set([
  'user_not_found',
  'otp_disabled',
  'signup_disabled',
  'user_banned',
  'invalid_credentials',
]);

function serviceFailure(error: AuthFailure): string | null {
  if (error.status === 429 || error.code === 'over_request_rate_limit' || error.code === 'over_sms_send_rate_limit') return limited;
  if (error.code === 'captcha_failed') return 'لم تكتمل خطوة التحقق. أعد المحاولة لإكمالها.';
  if (error.name === 'AuthRetryableFetchError' || error.status === 0 || (error.status !== undefined && error.status >= 500)
    || error.code === 'request_timeout' || error.code === 'phone_provider_disabled') return unavailable;
  return null;
}

export async function requestPhoneCode(auth: PhoneAuth, phone: string, captcha: string): Promise<{ showCodeEntry: boolean; message: string }> {
  try {
    const { error } = await auth.signInWithOtp({ phone, options: { shouldCreateUser: false, captchaToken: captcha } });
    if (error) {
      const failure = serviceFailure(error);
      if (failure) return { showCodeEntry: false, message: failure };
      if (!error.code || !maskedRequestFailures.has(error.code)) {
        return { showCodeEntry: false, message: unavailable };
      }
    }
    // Preserve identical feedback for accepted requests and known account-specific
    // rejections only. In particular, otp_disabled can also reject creation of an
    // unknown account. Unknown provider failures must not advance the UI.
    return { showCodeEntry: true, message: requestAccepted };
  } catch {
    return { showCodeEntry: false, message: unavailable };
  }
}

export async function verifyPhoneCode(auth: PhoneAuth, phone: string, token: string): Promise<{ verified: boolean; message: string }> {
  try {
    const { data, error } = await auth.verifyOtp({ phone, token, type: 'sms' });
    if (error) return { verified: false, message: serviceFailure(error)
      ?? (error.code === 'otp_expired' || error.code === 'invalid_credentials'
        ? 'الرمز غير صحيح أو انتهت صلاحيته. تحقق منه أو اطلب رمزًا جديدًا.'
        : 'تعذر إكمال التحقق الآن. حاول مرة أخرى لاحقًا.') };
    // An empty/malformed successful provider response must not trigger navigation.
    if (!data.session?.access_token || !data.user?.id) return { verified: false, message: unavailable };
    return { verified: true, message: 'تم التحقق. جارٍ فتح دوراتك…' };
  } catch {
    return { verified: false, message: unavailable };
  }
}
