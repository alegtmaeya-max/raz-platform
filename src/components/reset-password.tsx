'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { browserSupabase } from '@/lib/supabase/browser';
import { passwordProblem } from '@/lib/password-policy';
import { loginPathFor, readRecoveryLink, resetUpdateError, type Portal } from '@/lib/password-recovery';
import './field-validation.css';
import './staff-auth.css';

type Phase = 'checking' | 'ready' | 'expired' | 'done';

export function ResetPassword({ portal, enabled }: { portal: Portal; enabled: boolean }) {
  const router = useRouter();
  const busyRef = useRef(false);
  const [phase, setPhase] = useState<Phase>('checking');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pwError = passwordProblem(password);
  const confirmError = confirm !== password ? 'كلمتا المرور غير متطابقتين.' : null;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      const link = readRecoveryLink(window.location.search, window.location.hash);
      const auth = browserSupabase().auth;
      try {
        if (link.kind === 'error') { if (!cancelled) setPhase('expired'); return; }
        if (link.kind === 'code') {
          const { error: exchange } = await auth.exchangeCodeForSession(link.code);
          if (exchange) { if (!cancelled) setPhase('expired'); return; }
        } else if (link.kind === 'token') {
          const { error: verify } = await auth.verifyOtp({ type: 'recovery', token_hash: link.tokenHash });
          if (verify) { if (!cancelled) setPhase('expired'); return; }
        }
        // Remove the one-time code from the address bar and history.
        window.history.replaceState(null, '', `/reset-password?portal=${portal}`);
        const { data } = await auth.getSession();
        if (!cancelled) setPhase(data.session ? 'ready' : 'expired');
      } catch { if (!cancelled) setPhase('expired'); }
    })();
    return () => { cancelled = true; };
  }, [enabled, portal]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) return;
    setTouched(true); setError('');
    if (pwError || confirmError) return;
    busyRef.current = true; setBusy(true);
    try {
      const auth = browserSupabase().auth;
      const { error: updateError } = await auth.updateUser({ password });
      if (updateError) {
        setError(resetUpdateError(updateError.status, updateError.message));
        if (/session|jwt|expired|missing/i.test(updateError.message)) setPhase('expired');
        return;
      }
      // The recovery session is only for choosing a password; sign in again explicitly.
      await auth.signOut();
      setPassword(''); setConfirm('');
      setPhase('done');
      router.replace(`${loginPathFor(portal)}?reset=done`);
    } catch { setError('تعذر الاتصال بخدمة الحسابات. تحقق من اتصالك ثم أعد المحاولة.'); }
    finally { busyRef.current = false; setBusy(false); }
  }

  if (!enabled) return <div className="notice" role="status">استعادة كلمة المرور غير متاحة حاليًا.</div>;
  if (phase === 'checking') return <p role="status" aria-live="polite">جارٍ التحقق من الرابط…</p>;
  if (phase === 'expired') return <div className="staff-auth" dir="rtl">
    <div className="notice" role="alert">انتهت صلاحية الرابط أو سبق استخدامه.</div>
    <p className="staff-auth-help"><Link className="button" href={`/forgot-password?portal=${portal}`}>اطلب رابطًا جديدًا</Link></p>
  </div>;
  if (phase === 'done') return <p role="status" aria-live="polite">تم تغيير كلمة المرور. جارٍ فتح صفحة الدخول…</p>;
  const show = (value: string | null) => (touched ? value : null);
  return <div className="staff-auth" dir="rtl">
    <form className="staff-auth-form" onSubmit={submit} aria-busy={busy} noValidate>
      <div className="staff-auth-field"><label htmlFor="reset-password">كلمة المرور الجديدة</label>
        <div className="staff-auth-input-row">
          <input id="reset-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" dir="ltr" required maxLength={128} value={password} onChange={e => setPassword(e.target.value)} aria-invalid={Boolean(show(pwError))} aria-describedby="reset-password-error" />
          <button className="staff-auth-reveal" type="button" aria-controls="reset-password" aria-pressed={showPassword} onClick={() => setShowPassword(v => !v)}>{showPassword ? 'إخفاء' : 'إظهار'}<span className="staff-auth-sr-only"> كلمة المرور</span></button>
        </div>
        <p id="reset-password-error" className="field-validation-error" aria-live="polite">{show(pwError)}</p>
        <p className="hint">10 أحرف على الأقل، وتتضمن حرفًا ورقمًا.</p></div>
      <div className="staff-auth-field"><label htmlFor="reset-confirm">تأكيد كلمة المرور</label>
        <input id="reset-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password" dir="ltr" required maxLength={128} value={confirm} onChange={e => setConfirm(e.target.value)} aria-invalid={Boolean(show(confirmError))} aria-describedby="reset-confirm-error" />
        <p id="reset-confirm-error" className="field-validation-error" aria-live="polite">{show(confirmError)}</p></div>
      <button className="button" type="submit" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ كلمة المرور'}</button>
    </form>
    <div role="status" aria-live="polite" className="staff-auth-feedback">{error && <p className="form-error">{error}</p>}</div>
  </div>;
}
