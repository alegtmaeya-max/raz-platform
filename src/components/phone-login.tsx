'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Turnstile } from '@marsidev/react-turnstile';
import { browserSupabase } from '@/lib/supabase/browser';
import { normalizeSaudiMobile } from '@/lib/rules';

export function PhoneLogin({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [recipient, setRecipient] = useState('');
  const [token, setToken] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [captchaKey, setCaptchaKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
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
    const code = token.trim().replace(/[٠-٩]/g, (n) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(n)));
    if (!/^\d{6,10}$/.test(code)) { setMessage('أدخل رمز التحقق كما وصلك في الرسالة.'); return; }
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
      <input id="phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr" required maxLength={24} placeholder="05xxxxxxxx" value={phone} onChange={(event) => setPhone(event.target.value)} disabled={busy} />
      <p className="hint">نستخدم الرقم للتحقق من وصولك إلى الدورات المسجل فيها.</p>
      <Turnstile key={captchaKey} siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!} onSuccess={setCaptcha} onExpire={() => setCaptcha('')} onError={() => { setCaptcha(''); setMessage('تعذر تحميل خطوة التحقق. أعد المحاولة لاحقًا.'); }} options={{ language: 'ar' }} />
      <button className="button" disabled={busy || !captcha}>{busy ? 'جارٍ إرسال الطلب…' : 'أرسل رمز التحقق'}</button>
    </form> : <form onSubmit={verify} className="form-stack">
      <label htmlFor="otp">رمز التحقق</label><p className="hint">الرقم: <bdi>{recipient}</bdi></p>
      <input id="otp" inputMode="numeric" autoComplete="one-time-code" dir="ltr" required minLength={6} maxLength={10} value={token} onChange={(event) => setToken(event.target.value)} disabled={busy} />
      <button className="button" disabled={busy}>{busy ? 'جارٍ التحقق…' : 'الدخول إلى دوراتي'}</button>
      <button className="text-button" type="button" disabled={busy} onClick={() => { setRecipient(''); setToken(''); setMessage(''); }}>تغيير الرقم أو طلب رمز جديد</button>
    </form>}
    <p className="feedback" role="status" aria-live="polite">{message}</p>
  </div>;
}
