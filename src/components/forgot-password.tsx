'use client';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { Turnstile } from '@marsidev/react-turnstile';
import { browserSupabase } from '@/lib/supabase/browser';
import { staffEmailError } from '@/lib/auth-field-validation';
import { cooldownLeftMs, loginPathFor, RECOVERY_SENT_MESSAGE, recoveryRequestError, resetRedirectUrl, type Portal } from '@/lib/password-recovery';
import './field-validation.css';
import './staff-auth.css';

export function ForgotPassword({ portal, enabled }: { portal: Portal; enabled: boolean }) {
  const submitting = useRef(false);
  const lastSent = useRef<number | null>(null);
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [captchaKey, setCaptchaKey] = useState(0);
  const captchaSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const emailError = staffEmailError(email, 'أدخل بريدك الإلكتروني.');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || submitting.current) return;
    setTouched(true); setError(''); setMessage('');
    if (emailError) return;
    const wait = cooldownLeftMs(lastSent.current, Date.now());
    if (wait > 0) { setError(`انتظر ${Math.ceil(wait / 1000)} ثانية قبل طلب رابط جديد.`); return; }
    if (captchaSiteKey && !captcha) { setError('أكمل خطوة التحقق أولًا.'); return; }
    submitting.current = true; setBusy(true);
    try {
      const { error: requestError } = await browserSupabase().auth.resetPasswordForEmail(email.trim(), {
        redirectTo: resetRedirectUrl(window.location.origin, portal),
        ...(captchaSiteKey ? { captchaToken: captcha } : {}),
      });
      const shown = requestError ? recoveryRequestError(requestError.status) : null;
      if (shown) { setError(shown); return; }
      lastSent.current = Date.now();
      setMessage(RECOVERY_SENT_MESSAGE);
    } catch {
      setError('تعذر الاتصال بالخدمة. تحقق من اتصالك ثم أعد المحاولة.');
    } finally {
      submitting.current = false; setBusy(false);
      if (captchaSiteKey) { setCaptcha(''); setCaptchaKey(key => key + 1); }
    }
  }

  if (!enabled) return <div className="notice" role="status">استعادة كلمة المرور غير متاحة حاليًا. حاول لاحقًا.</div>;
  return <div className="staff-auth" dir="rtl">
    <form className="staff-auth-form" onSubmit={submit} aria-busy={busy} noValidate>
      <div className="staff-auth-field"><label htmlFor="forgot-email">البريد الإلكتروني</label>
        <input id="forgot-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} dir="ltr" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} aria-invalid={Boolean(touched && emailError)} aria-describedby="forgot-email-error" />
        <p id="forgot-email-error" className="field-validation-error" aria-live="polite">{touched ? emailError : null}</p></div>
      {captchaSiteKey && <div className="staff-auth-captcha">
        <Turnstile key={captchaKey} siteKey={captchaSiteKey} onSuccess={setCaptcha} onExpire={() => setCaptcha('')} onError={() => { setCaptcha(''); setError('تعذر تحميل خطوة التحقق. أعد تحميل الصفحة للمحاولة مجددًا.'); }} options={{ language: 'ar', size: 'compact' }} />
      </div>}
      <button className="button" type="submit" disabled={busy || Boolean(captchaSiteKey && !captcha)}>{busy ? 'جارٍ الإرسال…' : 'أرسل رابط الاستعادة'}</button>
    </form>
    <div role="status" aria-live="polite" className="staff-auth-feedback">{error && <p className="form-error">{error}</p>}{message && <p>{message}</p>}</div>
    <p className="staff-auth-help"><Link href={loginPathFor(portal)}>العودة إلى تسجيل الدخول</Link></p>
  </div>;
}
