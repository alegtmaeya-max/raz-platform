'use client';
import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Turnstile } from '@marsidev/react-turnstile';
import { browserSupabase } from '@/lib/supabase/browser';
import { staffEmailError } from '@/lib/auth-field-validation';
import { passwordProblem } from '@/lib/password-policy';
import type { LegalCurrent } from '@/lib/legal/documents-data';
import './field-validation.css';
import './staff-auth.css';

type Mode = 'signin' | 'signup';

export function LearnerEmailAuth({ enabled, next, legal }: { enabled: boolean; next: string; legal: LegalCurrent }) {
  const router = useRouter();
  const submitting = useRef(false);
  const [mode, setMode] = useState<Mode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [captchaKey, setCaptchaKey] = useState(0);
  const captchaSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const emailError = staffEmailError(email, 'أدخل بريدك الإلكتروني.');
  const nameError = mode === 'signup' && fullName.trim().length < 2 ? 'اكتب اسمك الكامل كما تريده في الشهادة.' : null;
  const pwError = mode === 'signup' ? passwordProblem(password) : (password ? null : 'أدخل كلمة المرور.');
  const confirmError = mode === 'signup' && confirm !== password ? 'كلمتا المرور غير متطابقتين.' : null;
  const legalReady = Boolean(legal.privacy && legal.terms);
  const agreeError = mode === 'signup' && legalReady && !agreed ? 'وافق على الشروط والأحكام وسياسة الخصوصية للمتابعة.' : null;

  function switchMode(target: Mode) {
    setMode(target); setError(''); setMessage(''); setTouched(false); setConfirm('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || submitting.current) return;
    setTouched(true); setError(''); setMessage('');
    if (emailError || nameError || pwError || confirmError || (mode === 'signup' && (!legalReady || agreeError))) return;
    if (captchaSiteKey && !captcha) { setError('أكمل خطوة التحقق أولًا.'); return; }
    submitting.current = true; setBusy(true);
    let navigating = false;
    try {
      const auth = browserSupabase().auth;
      if (mode === 'signin') {
        const { error: signInError } = await auth.signInWithPassword({ email: email.trim(), password, ...(captchaSiteKey ? { options: { captchaToken: captcha } } : {}) });
        if (signInError) {
          setError(signInError.status === 429 ? 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.'
            : /confirm/i.test(signInError.message) ? 'أكّد بريدك الإلكتروني من الرسالة المرسلة إليك ثم سجّل الدخول.'
            : signInError.status && signInError.status >= 500 ? 'تعذر تسجيل الدخول الآن. حاول لاحقًا.'
            : 'البريد الإلكتروني أو كلمة المرور غير صحيحة.');
          return;
        }
      } else {
        const { data, error: signUpError } = await auth.signUp({
          email: email.trim(), password,
          options: { ...(captchaSiteKey ? { captchaToken: captcha } : {}), data: { full_name: fullName.trim(), accepted_legal_privacy: legal.privacy?.id, accepted_legal_terms: legal.terms?.id }, emailRedirectTo: `${window.location.origin}/access?next=${encodeURIComponent(next)}` },
        });
        if (signUpError) {
          setError(signUpError.status === 429 ? 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.'
            : /registered|exists/i.test(signUpError.message) ? 'هذا البريد مسجل مسبقًا. سجّل الدخول بدلًا من ذلك.'
            : /password/i.test(signUpError.message) ? 'كلمة المرور لا تستوفي متطلبات الأمان. اختر كلمة أقوى.'
            : 'تعذر إنشاء الحساب الآن. حاول مجددًا.');
          return;
        }
        if (!data.session) {
          // Email confirmation is on: Supabase avoids revealing whether the email already existed.
          setMessage('أرسلنا رسالة تأكيد إلى بريدك. افتح الرابط فيها ثم سجّل الدخول.');
          setPassword(''); setConfirm(''); setMode('signin');
          return;
        }
      }
      setPassword(''); setConfirm('');
      setMessage('تم الدخول. جارٍ فتح صفحتك…');
      navigating = true;
      router.replace(next);
      router.refresh();
    } catch {
      setError('تعذر الاتصال بخدمة الحسابات. تحقق من اتصالك ثم أعد المحاولة.');
    } finally {
      if (!navigating) {
        submitting.current = false; setBusy(false);
        // Turnstile tokens are single use; issue a fresh challenge after every attempt.
        if (captchaSiteKey) { setCaptcha(''); setCaptchaKey(key => key + 1); }
      }
    }
  }

  if (!enabled) return <div className="notice" role="status">الدخول غير متاح حاليًا. حاول مرة أخرى لاحقًا.</div>;

  const show = (value: string | null) => (touched ? value : null);
  return <div className="staff-auth" dir="rtl">
    <div className="segmented" role="tablist" aria-label="طريقة الوصول">
      <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'button' : 'button secondary'} onClick={() => switchMode('signin')}>تسجيل الدخول</button>
      <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'button' : 'button secondary'} onClick={() => switchMode('signup')}>حساب جديد</button>
    </div>
    <form className="staff-auth-form" onSubmit={submit} aria-busy={busy} noValidate>
      {mode === 'signup' && <div className="staff-auth-field"><label htmlFor="learner-name">الاسم الكامل</label>
        <input id="learner-name" autoComplete="name" required maxLength={160} value={fullName} onChange={e => setFullName(e.target.value)} aria-invalid={Boolean(show(nameError))} aria-describedby="learner-name-error" />
        <p id="learner-name-error" className="field-validation-error" aria-live="polite">{show(nameError)}</p></div>}
      <div className="staff-auth-field"><label htmlFor="learner-email">البريد الإلكتروني</label>
        <input id="learner-email" type="email" inputMode="email" autoComplete={mode === 'signin' ? 'username' : 'email'} autoCapitalize="none" spellCheck={false} dir="ltr" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} aria-invalid={Boolean(show(emailError))} aria-describedby="learner-email-error" />
        <p id="learner-email-error" className="field-validation-error" aria-live="polite">{show(emailError)}</p></div>
      <div className="staff-auth-field"><label htmlFor="learner-password">كلمة المرور</label>
        <div className="staff-auth-input-row">
          <input id="learner-password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} dir="ltr" required maxLength={128} value={password} onChange={e => setPassword(e.target.value)} aria-invalid={Boolean(show(pwError))} aria-describedby="learner-password-error" />
          <button className="staff-auth-reveal" type="button" aria-controls="learner-password" aria-pressed={showPassword} onClick={() => setShowPassword(v => !v)}>{showPassword ? 'إخفاء' : 'إظهار'}<span className="staff-auth-sr-only"> كلمة المرور</span></button>
        </div>
        <p id="learner-password-error" className="field-validation-error" aria-live="polite">{show(pwError)}</p></div>
      {mode === 'signup' && <div className="staff-auth-field"><label htmlFor="learner-confirm">تأكيد كلمة المرور</label>
        <input id="learner-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password" dir="ltr" required maxLength={128} value={confirm} onChange={e => setConfirm(e.target.value)} aria-invalid={Boolean(show(confirmError))} aria-describedby="learner-confirm-error" />
        <p id="learner-confirm-error" className="field-validation-error" aria-live="polite">{show(confirmError)}</p>
        <p className="hint">10 أحرف على الأقل، وتتضمن حرفًا ورقمًا.</p></div>}
      {mode === 'signup' && (legalReady
        ? <div className="staff-auth-field"><label className="staff-auth-consent" htmlFor="learner-agree">
            <input id="learner-agree" type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} aria-invalid={Boolean(show(agreeError))} aria-describedby="learner-agree-error" />
            <span>قرأت <Link href="/terms" target="_blank">الشروط والأحكام</Link> و<Link href="/privacy" target="_blank">سياسة الخصوصية</Link> وأوافق عليهما.</span></label>
          <p id="learner-agree-error" className="field-validation-error" aria-live="polite">{show(agreeError)}</p></div>
        : <div className="notice" role="status">إنشاء الحسابات الجديدة غير متاح حاليًا حتى تُعتمد سياسة الخصوصية والشروط والأحكام. إن كان لديك حساب فسجّل الدخول.</div>)}
      {captchaSiteKey && <div className="staff-auth-captcha">
        <Turnstile key={captchaKey} siteKey={captchaSiteKey} onSuccess={setCaptcha} onExpire={() => setCaptcha('')} onError={() => { setCaptcha(''); setError('تعذر تحميل خطوة التحقق. أعد تحميل الصفحة للمحاولة مجددًا.'); }} options={{ language: 'ar', size: 'compact' }} />
      </div>}
      <button className="button" type="submit" disabled={busy || Boolean(captchaSiteKey && !captcha) || (mode === 'signup' && !legalReady)}>{busy ? 'جارٍ المتابعة…' : mode === 'signin' ? 'دخول' : 'إنشاء الحساب'}</button>
    </form>
    <div role="status" aria-live="polite" className="staff-auth-feedback">{error && <p className="form-error">{error}</p>}{message && <p>{message}</p>}</div>
    {mode === 'signin' && <p className="staff-auth-help"><Link href="/forgot-password?portal=learner">نسيت كلمة المرور؟</Link></p>}
  </div>;
}
