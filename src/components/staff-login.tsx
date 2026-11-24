'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Turnstile } from '@marsidev/react-turnstile';
import { browserSupabase } from '@/lib/supabase/browser';
import './field-validation.css';
import { staffEmailError } from '@/lib/auth-field-validation';
import './staff-auth.css';

export function StaffLogin({ enabled = true }: { enabled?: boolean }) {
  const router = useRouter();
  const submitting = useRef(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [captcha, setCaptcha] = useState('');
  const [captchaKey, setCaptchaKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const captchaSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const emailError = staffEmailError(email);
  const visibleEmailError = emailTouched || email.length > 0 ? emailError : null;

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || submitting.current) return;
    setEmailTouched(true);
    setPasswordTouched(true);
    if (emailError || !password) return;
    if (captchaSiteKey && !captcha) {
      setMessage('أكمل خطوة التحقق أولًا.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setMessage('');
    let navigating = false;
    try {
      // Staff accounts are provisioned separately; this form only signs in.
      const { error } = await browserSupabase().auth.signInWithPassword({
        email: email.trim(),
        password,
        ...(captchaSiteKey ? { options: { captchaToken: captcha } } : {}),
      });
      if (error) {
        setMessage(error.status === 429
          ? 'وصلت إلى حد المحاولات. انتظر قليلًا ثم حاول مجددًا.'
          : error.status && error.status >= 500
            ? 'تعذر تسجيل الدخول الآن. حاول مرة أخرى لاحقًا.'
            : 'تعذر تسجيل الدخول. تحقق من البريد الإلكتروني وكلمة المرور ثم أعد المحاولة.');
        return;
      }
      setPassword('');
      setMessage('تم تسجيل الدخول. جارٍ فتح لوحة التحكم…');
      navigating = true;
      // The server checks the current staff role before serving admin data.
      router.replace('/admin');
      router.refresh();
    } catch {
      setMessage('تعذر الاتصال بخدمة الدخول. تحقق من اتصالك ثم أعد المحاولة.');
    } finally {
      if (!navigating) {
        submitting.current = false;
        setBusy(false);
        setCaptcha('');
        setCaptchaKey((key) => key + 1);
      }
    }
  }

  if (!enabled) {
    return <div className="notice" role="status">دخول فريق العمل غير متاح حاليًا. حاول مرة أخرى لاحقًا.</div>;
  }

  return <div className="staff-auth" dir="rtl">
    <form className="staff-auth-form" onSubmit={signIn} aria-busy={busy} aria-describedby="staff-login-feedback">
      <div className="staff-auth-field">
        <label htmlFor="staff-email">البريد الإلكتروني للعمل</label>
        <input id="staff-email" name="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} dir="ltr" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} onBlur={() => setEmailTouched(true)} disabled={busy} aria-invalid={Boolean(visibleEmailError)} aria-describedby="staff-email-error" />
        <p id="staff-email-error" className="field-validation-error" aria-live="polite">{visibleEmailError}</p>
      </div>
      <div className="staff-auth-field">
        <label htmlFor="staff-password">كلمة المرور</label>
        <div className="staff-auth-input-row">
          <input id="staff-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" dir="ltr" required value={password} onChange={(event) => setPassword(event.target.value)} onBlur={() => setPasswordTouched(true)} disabled={busy} aria-invalid={passwordTouched && !password} aria-describedby="staff-password-error" />
          <button className="staff-auth-reveal" type="button" aria-controls="staff-password" aria-pressed={showPassword} onClick={() => setShowPassword((shown) => !shown)} disabled={busy}>{showPassword ? 'إخفاء' : 'إظهار'}<span className="staff-auth-sr-only"> كلمة المرور</span></button>
        </div>
        <p id="staff-password-error" className="field-validation-error" aria-live="polite">{passwordTouched && !password ? 'أدخل كلمة المرور.' : null}</p>
      </div>
      {captchaSiteKey && <div className="staff-auth-captcha">
        <Turnstile key={captchaKey} siteKey={captchaSiteKey} onSuccess={setCaptcha} onExpire={() => setCaptcha('')} onError={() => { setCaptcha(''); setMessage('تعذر تحميل خطوة التحقق. أعد تحميل الصفحة للمحاولة مجددًا.'); }} options={{ language: 'ar', size: 'compact' }} />
      </div>}
      <button className="button" type="submit" disabled={busy || Boolean(emailError) || !password || Boolean(captchaSiteKey && !captcha)}>{busy ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}</button>
    </form>
    <p id="staff-login-feedback" className="staff-auth-feedback" role="status" aria-live="polite" aria-atomic="true">{message}</p>
    <p className="staff-auth-help"><Link href="/forgot-password?portal=staff">نسيت كلمة المرور؟</Link></p>
    <p className="staff-auth-help">الدخول مخصص لحسابات فريق العمل المعتمدة. إذا تعذّر الوصول إلى حسابك، تواصل مع مسؤول المنصة.</p>
  </div>;
}
