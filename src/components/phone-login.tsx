'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Turnstile } from '@marsidev/react-turnstile';
import { browserSupabase } from '@/lib/supabase/browser';
import './field-validation.css';
import { normalizeSaudiMobile } from '@/lib/rules';
import { normalizeVerificationCode, verificationCodeError } from '@/lib/auth-field-validation';

export function PhoneLogin({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [recipient, setRecipient] = useState('');
  const [token, setToken] = useState('');
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [tokenTouched, setTokenTouched] = useState(false);
  const [captcha, setCaptcha] = useState('');
  const [captchaKey, setCaptchaKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const phoneError = normalizeSaudiMobile(phone) ? null : 'أدخل رقم جوال سعودي صحيحًا، مثل 05xxxxxxxx.';
  const tokenError = verificationCodeError(token, 'sms');
  const visiblePhoneError = phoneTouched || phone.length > 0 ? phoneError : null;
  const visibleTokenError = tokenTouched || token.length > 0 ? tokenError : null;
  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy || !enabled) return;
    const normalized = normalizeSaudiMobile(phone);
    if (!normalized) { setMessage('أدخل رقم جوال سعودي صحيحًا، مثل 05xxxxxxxx.'); return; }
    if (!captcha) { setMessage('أكمل خطوة التحقق أولًا.'); return; }
    setBusy(true); setMessage('');
    try {
      // Access-only: enrollment provisions the user later. This page never creates users.
      const { error } = await browserSupabase().auth.signInWithOtp({ phone: normalized, options: { shouldCreateUser: false, captchaToken: captcha } });
      if (error?.status === 429) { setMessage('وصلت إلى حد المحاولات. انتظر قليلًا ثم حاول مجددًا.'); return; }
      // Same visible result for unknown and registered numbers to reduce enumeration.
      setRecipient(normalized);
      setMessage('إذا كان الرقم مرتبطًا بتسجيل قائم، فسيصلك رمز التحقق.');
    } catch { setMessage('تعذر الاتصال. تحقق من اتصالك ثم أعد المحاولة.'); }
    finally { setBusy(false); setCaptcha(''); setCaptchaKey((key) => key + 1); }
  }
  async function verify(event: FormEvent) {
    event.preventDefault();
    if (busy || !enabled) return;
    const code = normalizeVerificationCode(token);
    if (tokenError) { setTokenTouched(true); return; }
    setBusy(true); setMessage('');
    try {
      const { error } = await browserSupabase().auth.verifyOtp({ phone: recipient, token: code, type: 'sms' });
      if (error) { setMessage('الرمز غير صحيح أو انتهت صلاحيته. تحقق منه أو اطلب رمزًا جديدًا.'); return; }
      router.replace('/my-courses'); router.refresh();
    } catch { setMessage('تعذر التحقق الآن. حاول مرة أخرى.'); }
    finally { setBusy(false); }
  }
  if (!enabled) return <div className="notice" role="status">الدخول غير متاح حاليًا. سنفعّله مع فتح التسجيل في الدورات.</div>;
  return <div>
    {!recipient ? <form onSubmit={send} className="form-stack">
      <label htmlFor="phone">رقم الجوال المسجل في الدورة</label>
      <input className="validated-input" id="phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr" required maxLength={24} placeholder="05xxxxxxxx" value={phone} onChange={(event) => setPhone(event.target.value)} onBlur={() => setPhoneTouched(true)} disabled={busy} aria-invalid={Boolean(visiblePhoneError)} aria-describedby="phone-hint phone-error" />
      <p className="hint" id="phone-hint">نستخدم الرقم للتحقق من وصولك إلى الدورات المسجل فيها.</p>
      <p className="field-validation-error" id="phone-error" aria-live="polite">{visiblePhoneError}</p>
      <Turnstile key={captchaKey} siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!} onSuccess={setCaptcha} onExpire={() => setCaptcha('')} onError={() => { setCaptcha(''); setMessage('تعذر تحميل خطوة التحقق. أعد المحاولة لاحقًا.'); }} options={{ language: 'ar' }} />
      <button className="button" disabled={busy || !captcha || Boolean(phoneError)}>{busy ? 'جارٍ إرسال الطلب…' : 'أرسل رمز التحقق'}</button>
    </form> : <form onSubmit={verify} className="form-stack">
      <label htmlFor="otp">رمز التحقق</label><p className="hint">الرقم: <bdi>{recipient}</bdi></p>
      <input className="validated-input" id="otp" inputMode="numeric" autoComplete="one-time-code" dir="ltr" required minLength={6} maxLength={24} value={token} onChange={(event) => setToken(normalizeVerificationCode(event.target.value))} onBlur={() => setTokenTouched(true)} disabled={busy} aria-invalid={Boolean(visibleTokenError)} aria-describedby="otp-hint otp-error" />
      <p className="hint" id="otp-hint">أدخل الرمز كاملًا من الرسالة؛ يقبل الأرقام العربية والإنجليزية.</p>
      <p className="field-validation-error" id="otp-error" aria-live="polite">{visibleTokenError}</p>
      <button className="button" disabled={busy || Boolean(tokenError)}>{busy ? 'جارٍ التحقق…' : 'الدخول إلى دوراتي'}</button>
      <button className="text-button" type="button" disabled={busy} onClick={() => { setRecipient(''); setToken(''); setTokenTouched(false); setMessage(''); }}>تغيير الرقم أو طلب رمز جديد</button>
    </form>}
    <p className="feedback" role="status" aria-live="polite">{message}</p>
  </div>;
}
