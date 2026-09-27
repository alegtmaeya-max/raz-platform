'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Turnstile } from '@marsidev/react-turnstile';
import { browserSupabase } from '@/lib/supabase/browser';
import './field-validation.css';
import { normalizeSaudiMobile } from '@/lib/rules';
import { normalizeVerificationCode, verificationCodeError } from '@/lib/auth-field-validation';
import { requestPhoneCode, verifyPhoneCode } from '@/lib/phone-auth';

export function PhoneLogin({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const submitting = useRef(false);
  const phoneInput = useRef<HTMLInputElement>(null);
  const otpInput = useRef<HTMLInputElement>(null);
  const focusPhoneAfterReset = useRef(false);
  const [phone, setPhone] = useState('');
  const [recipient, setRecipient] = useState('');
  const [token, setToken] = useState('');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [tokenTouched, setTokenTouched] = useState(false);
  const [captcha, setCaptcha] = useState('');
  const [captchaKey, setCaptchaKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (recipient) {
      otpInput.current?.focus();
      return;
    }
    if (focusPhoneAfterReset.current) {
      focusPhoneAfterReset.current = false;
      phoneInput.current?.focus();
    }
  }, [recipient]);
  const phoneError = normalizeSaudiMobile(phone) ? null : 'أدخل رقم جوال سعودي صحيحًا، مثل 05xxxxxxxx.';
  const tokenError = verificationCodeError(token, 'sms');
  const visiblePhoneError = phoneTouched || phone.length > 0 ? phoneError : null;
  const visibleTokenError = tokenTouched || token.length > 0 ? tokenError : null;
  async function send(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || !enabled) return;
    const normalized = normalizeSaudiMobile(phone);
    if (!normalized) { setMessage('أدخل رقم جوال سعودي صحيحًا، مثل 05xxxxxxxx.'); return; }
    if (!captcha) { setMessage('أكمل خطوة التحقق أولًا.'); return; }
    submitting.current = true;
    setBusy(true); setMessage('');
    try {
      const result = await requestPhoneCode(browserSupabase().auth, normalized, captcha);
      if (result.showCodeEntry) setRecipient(normalized);
      setMessage(result.message);
    } catch { setMessage('تعذر الاتصال. تحقق من اتصالك ثم أعد المحاولة.'); }
    finally { submitting.current = false; setBusy(false); setCaptcha(''); setCaptchaKey((key) => key + 1); }
  }
  async function verify(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || !enabled || !recipient) return;
    const code = normalizeVerificationCode(token);
    if (tokenError) { setTokenTouched(true); return; }
    submitting.current = true;
    setBusy(true); setMessage('');
    let navigating = false;
    try {
      const result = await verifyPhoneCode(browserSupabase().auth, recipient, code);
      setMessage(result.message);
      if (!result.verified) return;
      setToken('');
      navigating = true;
      router.replace('/my-courses'); router.refresh();
    } catch { setMessage('تعذر التحقق الآن. حاول مرة أخرى.'); }
    finally { if (!navigating) { submitting.current = false; setBusy(false); } }
  }
  if (!enabled) return <div className="notice" role="status">الدخول غير متاح حاليًا. سنفعّله مع فتح التسجيل في الدورات.</div>;
  return <div>
    {!recipient ? <form onSubmit={send} className="form-stack" aria-busy={busy} aria-describedby="phone-login-feedback">
      <label htmlFor="phone">رقم الجوال المسجل في الدورة</label>
      <input ref={phoneInput} className="validated-input" id="phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr" required maxLength={24} placeholder="05xxxxxxxx" value={phone} onChange={(event) => setPhone(event.target.value)} onBlur={() => setPhoneTouched(true)} disabled={busy} aria-invalid={Boolean(visiblePhoneError)} aria-describedby="phone-hint phone-error" />
      <p className="hint" id="phone-hint">نستخدم الرقم للتحقق من وصولك إلى الدورات المسجل فيها.</p>
      <p className="field-validation-error" id="phone-error" aria-live="polite">{visiblePhoneError}</p>
      <Turnstile key={captchaKey} siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!} onSuccess={setCaptcha} onExpire={() => setCaptcha('')} onError={() => { setCaptcha(''); setMessage('تعذر تحميل خطوة التحقق. أعد المحاولة لاحقًا.'); }} options={{ language: 'ar' }} />
      <button className="button" disabled={busy || !captcha || Boolean(phoneError)}>{busy ? 'جارٍ إرسال الطلب…' : 'أرسل رمز التحقق'}</button>
    </form> : <form onSubmit={verify} className="form-stack" aria-busy={busy} aria-describedby="phone-login-feedback">
      <label htmlFor="otp">رمز التحقق</label><p className="hint">الرقم: <bdi>{recipient}</bdi></p>
      <input ref={otpInput} className="validated-input" id="otp" inputMode="numeric" autoComplete="one-time-code" dir="ltr" required minLength={6} maxLength={24} value={token} onChange={(event) => setToken(normalizeVerificationCode(event.target.value))} onBlur={() => setTokenTouched(true)} disabled={busy} aria-invalid={Boolean(visibleTokenError)} aria-describedby="otp-hint otp-error" />
      <p className="hint" id="otp-hint">أدخل الرمز كاملًا من الرسالة؛ يقبل الأرقام العربية والإنجليزية.</p>
      <p className="field-validation-error" id="otp-error" aria-live="polite">{visibleTokenError}</p>
      <button className="button" disabled={busy || Boolean(tokenError)}>{busy ? 'جارٍ التحقق…' : 'الدخول إلى دوراتي'}</button>
      <button className="text-button" type="button" disabled={busy} onClick={() => { if (submitting.current) return; focusPhoneAfterReset.current = true; setRecipient(''); setToken(''); setTokenTouched(false); setMessage(''); }}>تغيير الرقم أو طلب رمز جديد</button>
    </form>}
    <p id="phone-login-feedback" className="feedback" role="status" aria-live="polite" aria-atomic="true">{message}</p>
  </div>;
}
