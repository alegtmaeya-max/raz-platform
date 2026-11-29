'use client';
import { useRef, useState, type FormEvent } from 'react';
import { browserSupabase } from '@/lib/supabase/browser';
import { passwordProblem } from '@/lib/password-policy';
import './staff-auth.css';

/** The database refuses every other request until the password really changed (account_password_changed checks it). */
export function ForcePasswordChange() {
  const busyRef = useRef(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) return;
    setError('');
    const problem = passwordProblem(password);
    if (problem) { setError(problem); return; }
    if (password !== confirm) { setError('كلمتا المرور غير متطابقتين.'); return; }
    busyRef.current = true; setBusy(true);
    try {
      const client = browserSupabase();
      const { error: updateError } = await client.auth.updateUser({ password });
      if (updateError) {
        setError(updateError.status === 429 ? 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.'
          : /same|different/i.test(updateError.message) ? 'اختر كلمة مرور مختلفة عن المؤقتة.'
          : 'تعذر تغيير كلمة المرور. حاول مجددًا.');
        return;
      }
      const { error: markError } = await client.rpc('account_password_changed');
      if (markError) { setError('تغيّرت كلمة المرور لكن تعذر إكمال التحقق. أعد المحاولة أو سجّل الدخول من جديد.'); return; }
      const { data } = await client.rpc('access_context');
      const staff = Array.isArray(data?.roles) && data.roles.length > 0;
      window.location.assign(staff ? '/admin' : '/my-courses');
    } catch { setError('تعذر الاتصال بخدمة الحسابات. تحقق من اتصالك ثم أعد المحاولة.'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function signOut() {
    try { await browserSupabase().auth.signOut(); } catch { /* the session is refused by the database anyway */ }
    window.location.assign('/');
  }
  return <form className="staff-auth-form" onSubmit={submit} aria-busy={busy}>
    <div className="staff-auth-field"><label htmlFor="forced-password">كلمة المرور الجديدة</label>
      <input id="forced-password" type="password" autoComplete="new-password" dir="ltr" required minLength={10} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} /></div>
    <div className="staff-auth-field"><label htmlFor="forced-confirm">تأكيد كلمة المرور</label>
      <input id="forced-confirm" type="password" autoComplete="new-password" dir="ltr" required minLength={10} maxLength={128} value={confirm} onChange={e => setConfirm(e.target.value)} /></div>
    <p className="hint">10 أحرف على الأقل، وتتضمن حرفًا ورقمًا.</p>
    <button className="button" type="submit" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ كلمة المرور والمتابعة'}</button>
    <button className="button secondary" type="button" onClick={signOut} disabled={busy}>تسجيل الخروج</button>
    <div role="status" aria-live="polite">{error && <p className="form-error">{error}</p>}</div>
  </form>;
}
