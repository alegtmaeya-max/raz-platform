'use client';
import { useRef, useState, type FormEvent } from 'react';
import { browserSupabase } from '@/lib/supabase/browser';
import { passwordProblem } from '@/lib/password-policy';
import { useSubmitConfirmation } from '@/components/ui/confirm-dialog';
import './staff-auth.css';

export function ChangePassword() {
  const busyRef = useRef(false);
  const { guard, dialog } = useSubmitConfirmation();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) return;
    setMessage(''); setError('');
    const problem = passwordProblem(password);
    if (problem) { setError(problem); return; }
    if (password !== confirm) { setError('كلمتا المرور غير متطابقتين.'); return; }
    busyRef.current = true; setBusy(true);
    try {
      const { error: updateError } = await browserSupabase().auth.updateUser({ password });
      if (updateError) {
        setError(updateError.status === 429 ? 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.'
          : /reauth|recent/i.test(updateError.message) ? 'سجّل الخروج ثم الدخول مجددًا قبل تغيير كلمة المرور.'
          : /same|different/i.test(updateError.message) ? 'اختر كلمة مرور مختلفة عن الحالية.'
          : 'تعذر تغيير كلمة المرور. حاول مجددًا.');
        return;
      }
      setPassword(''); setConfirm('');
      setMessage('تم تغيير كلمة المرور.');
    } catch { setError('تعذر الاتصال بخدمة الحسابات. تحقق من اتصالك ثم أعد المحاولة.'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  return <div className="staff-auth"><form className="staff-auth-form" aria-busy={busy} onSubmit={(event) => {
    // Problems with the new password are shown first; the pop-up only asks once the form is acceptable.
    const acceptable = !passwordProblem(password) && password === confirm;
    if (acceptable && guard(event, { title: 'تغيير كلمة المرور؟', lead: 'ستُستبدل كلمة مرور حسابك بالجديدة، وتستخدمها في كل دخول قادم.', confirmLabel: 'تغيير كلمة المرور', tone: 'primary' })) return;
    void submit(event);
  }}>
    <div className="staff-auth-field"><label htmlFor="new-password">كلمة المرور الجديدة</label>
      <input id="new-password" type="password" autoComplete="new-password" dir="ltr" required minLength={10} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} /></div>
    <div className="staff-auth-field"><label htmlFor="confirm-password">تأكيد كلمة المرور</label>
      <input id="confirm-password" type="password" autoComplete="new-password" dir="ltr" required minLength={10} maxLength={128} value={confirm} onChange={e => setConfirm(e.target.value)} /></div>
    <p className="hint">10 أحرف على الأقل، وتتضمن حرفًا ورقمًا.</p>
    <button className="button" type="submit" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'تغيير كلمة المرور'}</button>{dialog}
    <div role="status" aria-live="polite">{error && <p className="form-error">{error}</p>}{message && <p>{message}</p>}</div>
  </form></div>;
}
