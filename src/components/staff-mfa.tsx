'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { Factor } from '@supabase/supabase-js';
import { browserSupabase } from '@/lib/supabase/browser';
import './field-validation.css';
import { normalizeVerificationCode, verificationCodeError } from '@/lib/auth-field-validation';
import './staff-auth.css';

type Enrollment = { id: string; qrCode: string | null; secret: string };
type Stage = 'loading' | 'load-error' | 'setup' | 'verify';
type Operation = 'enroll' | 'verify' | 'cancel' | null;

function qrImageSource(value: string): string | null {
  // Render provider SVG only as an isolated image, never as inline HTML or a remote URL.
  const prefix = /^data:image\/svg\+xml(?:;utf-8|;charset=utf-8)?,/i;
  let svg = value.replace(prefix, '').trim();
  if (!svg.startsWith('<') && prefix.test(value)) {
    try { svg = decodeURIComponent(svg); } catch { return null; }
  }
  if (!/^<svg[\s>]|^<\?xml[\s>]/i.test(svg)) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function StaffMfa() {
  const router = useRouter();
  const sequence = useRef(0);
  const working = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>('loading');
  const [operation, setOperation] = useState<Operation>(null);
  const [factors, setFactors] = useState<Factor[]>([]);
  const [pendingFactors, setPendingFactors] = useState<Factor[]>([]);
  const [selectedFactor, setSelectedFactor] = useState('');
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [qrFailed, setQrFailed] = useState(false);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [codeInvalid, setCodeInvalid] = useState(false);
  const [codeTouched, setCodeTouched] = useState(false);
  const codeError = verificationCodeError(code, 'totp');
  const visibleCodeError = codeTouched || code.length > 0 ? codeError : null;

  const loadFactors = useCallback(async () => {
    const request = ++sequence.current;
    setStage('loading');
    setMessage('');
    try {
      const { data, error } = await browserSupabase().auth.mfa.listFactors();
      if (request !== sequence.current) return;
      if (error) throw error;
      const verified = data.totp.filter((factor) => factor.status === 'verified');
      setFactors(verified);
      setPendingFactors(data.all.filter((factor) => factor.factor_type === 'totp' && factor.status === 'unverified'));
      setSelectedFactor(verified[0]?.id ?? '');
      setCode('');
      setCodeInvalid(false);
      setCodeTouched(false);
      setStage(verified.length ? 'verify' : 'setup');
    } catch {
      if (request !== sequence.current) return;
      setStage('load-error');
      setMessage('تعذر تحميل وسائل التحقق. أعد المحاولة، أو سجّل الدخول من جديد إذا انتهت الجلسة.');
    }
  }, []);

  useEffect(() => {
    void loadFactors();
    return () => { sequence.current += 1; };
  }, [loadFactors]);

  async function enroll() {
    if (working.current || stage !== 'setup') return;
    working.current = true;
    setOperation('enroll');
    setMessage('');
    try {
      const client = browserSupabase();
      // Recheck after other tabs may have completed an enrollment. Never replace a verified factor.
      const current = await client.auth.mfa.listFactors();
      if (current.error) throw current.error;
      if (current.data.totp.length) {
        await loadFactors();
        return;
      }
      const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', issuer: 'منصة راز' });
      if (error) {
        setMessage(error.status === 429
          ? 'وصلت إلى حد المحاولات. انتظر قليلًا ثم حاول مجددًا.'
          : 'تعذر بدء إعداد تطبيق التحقق. حاول مجددًا، أو ألغِ أي إعداد سابق غير مكتمل.');
        return;
      }
      setEnrollment({ id: data.id, qrCode: qrImageSource(data.totp.qr_code), secret: data.totp.secret });
      setQrFailed(false);
      setCode('');
      setCodeInvalid(false);
      setCodeTouched(false);
      setStage('verify');
    } catch {
      setMessage('تعذر الاتصال بخدمة التحقق. تحقق من اتصالك ثم أعد المحاولة.');
    } finally {
      working.current = false;
      setOperation(null);
    }
  }

  async function cancelPending(factorIds: string[]) {
    if (working.current || !factorIds.length) return;
    working.current = true;
    setOperation('cancel');
    setMessage('');
    try {
      const client = browserSupabase();
      const current = await client.auth.mfa.listFactors();
      if (current.error) throw current.error;
      // Cancellation is limited to unverified TOTP setup; active factors have no removal control.
      for (const factor of current.data.all) {
        if (factorIds.includes(factor.id) && factor.factor_type === 'totp' && factor.status === 'unverified') {
          const { error } = await client.auth.mfa.unenroll({ factorId: factor.id });
          if (error) throw error;
        }
      }
      setEnrollment(null);
      setCode('');
      await loadFactors();
    } catch {
      setMessage('تعذر إلغاء الإعداد غير المكتمل. حاول مرة أخرى.');
    } finally {
      working.current = false;
      setOperation(null);
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working.current) return;
    const normalized = normalizeVerificationCode(code);
    const factorId = enrollment?.id ?? selectedFactor;
    if (codeError) {
      setCodeTouched(true);
      setCodeInvalid(true);
      setMessage('أدخل الرمز المكوّن من ستة أرقام من تطبيق التحقق.');
      codeInput.current?.focus();
      return;
    }
    if (!factorId) {
      setMessage('اختر تطبيق التحقق ثم أعد المحاولة.');
      return;
    }
    working.current = true;
    setOperation('verify');
    setCodeInvalid(false);
    setMessage('');
    let navigating = false;
    try {
      // Always create a new challenge, including for a session already at AAL2.
      const { error } = await browserSupabase().auth.mfa.challengeAndVerify({ factorId, code: normalized });
      if (error) {
        if (error.status === 429) {
          setMessage('وصلت إلى حد المحاولات. انتظر قليلًا ثم جرّب رمزًا جديدًا.');
        } else if (error.code === 'mfa_verification_failed' || error.code === 'mfa_verification_rejected' || error.code === 'mfa_challenge_expired') {
          setCodeInvalid(true);
          setCode('');
          setMessage('الرمز غير صحيح أو انتهت صلاحيته. أدخل رمزًا جديدًا من تطبيق التحقق.');
        } else {
          setMessage('تعذر إكمال التحقق الآن. حاول مرة أخرى، أو سجّل الدخول من جديد إذا انتهت الجلسة.');
        }
        return;
      }
      // Keep enrollment secrets only in component memory, and discard them immediately on success.
      setEnrollment(null);
      setCode('');
      setMessage('تم التحقق. جارٍ فتح لوحة الإدارة…');
      navigating = true;
      router.replace('/admin');
      router.refresh();
    } catch {
      setMessage('تعذر الاتصال بخدمة التحقق. تحقق من اتصالك ثم أعد المحاولة.');
    } finally {
      if (!navigating) {
        working.current = false;
        setOperation(null);
      }
    }
  }

  const busy = operation !== null;

  return <div className="staff-auth" dir="rtl">
    {stage === 'loading' && <p className="notice" role="status">جارٍ تحميل وسائل التحقق…</p>}
    {stage === 'load-error' && <button className="button secondary" type="button" onClick={() => void loadFactors()}>إعادة المحاولة</button>}
    {stage === 'setup' && <div className="staff-auth-form" aria-busy={busy}>
      <div className="notice"><h2 className="staff-auth-title">إعداد تطبيق التحقق</h2><p>اربط حسابك بتطبيق تحقق على هاتفك. ستستخدم الرمز الذي يُنشئه التطبيق لإكمال الدخول إلى لوحة الإدارة.</p></div>
      <button className="button" type="button" disabled={busy} onClick={() => void enroll()}>{operation === 'enroll' ? 'جارٍ تجهيز الإعداد…' : 'ربط تطبيق التحقق'}</button>
      {pendingFactors.length > 0 && <div className="staff-auth-pending">
        <p className="hint">يوجد إعداد سابق لم يكتمل. يمكنك إلغاؤه إذا لم تعد تستخدم رمز الربط السابق.</p>
        <button className="text-button" type="button" disabled={busy} onClick={() => void cancelPending(pendingFactors.map((factor) => factor.id))}>{operation === 'cancel' ? 'جارٍ إلغاء الإعداد…' : 'إلغاء الإعداد السابق غير المكتمل'}</button>
      </div>}
    </div>}
    {stage === 'verify' && <div className="staff-auth-form">
      {enrollment ? <div className="staff-auth-enrollment">
        <ol className="staff-auth-steps"><li>افتح تطبيق التحقق واختر إضافة حساب.</li><li>امسح رمز الربط، أو أدخل المفتاح يدويًا.</li><li>أدخل الرمز المكوّن من ستة أرقام لإكمال الربط.</li></ol>
        {enrollment.qrCode && !qrFailed
          // A data URL image isolates SVG content and avoids passing a secret through an image optimizer.
          ? <img className="staff-auth-qr" src={enrollment.qrCode} width={240} height={240} alt="رمز ربط حسابك بتطبيق التحقق" referrerPolicy="no-referrer" onError={() => setQrFailed(true)} />
          : <p className="hint">تعذر عرض رمز الربط. استخدم المفتاح اليدوي أدناه.</p>}
        <details className="staff-auth-secret" open={!enrollment.qrCode || qrFailed}>
          <summary>إظهار مفتاح الإعداد اليدوي</summary>
          <p className="hint">اختر رمزًا يعتمد على الوقت في تطبيق التحقق، وأدخل هذا المفتاح. احتفظ به لنفسك.</p>
          <code dir="ltr">{enrollment.secret}</code>
        </details>
      </div> : <p id="staff-mfa-instructions">افتح تطبيق التحقق المرتبط بحسابك وأدخل الرمز الحالي لإكمال الدخول.</p>}
      <form className="staff-auth-form" onSubmit={verify} aria-busy={busy} aria-describedby="staff-mfa-feedback">
        {!enrollment && factors.length > 1 && <div className="staff-auth-field">
          <label htmlFor="staff-factor">تطبيق التحقق</label>
          <select id="staff-factor" value={selectedFactor} disabled={busy} onChange={(event) => { setSelectedFactor(event.target.value); setCode(''); setCodeInvalid(false); setCodeTouched(false); setMessage(''); }}>
            {factors.map((factor, index) => <option key={factor.id} value={factor.id}>{factor.friendly_name?.trim() || `تطبيق التحقق ${index + 1}`}</option>)}
          </select>
        </div>}
        <div className="staff-auth-field">
          <label htmlFor="staff-mfa-code">رمز التحقق</label>
          <input ref={codeInput} id="staff-mfa-code" className="staff-auth-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" dir="ltr" required maxLength={12} placeholder="000000" value={code} onChange={(event) => { setCode(normalizeVerificationCode(event.target.value)); setCodeInvalid(false); }} onBlur={() => setCodeTouched(true)} aria-invalid={codeInvalid || Boolean(visibleCodeError)} aria-describedby="staff-mfa-code-hint staff-mfa-code-error staff-mfa-feedback" disabled={busy} />
          <p id="staff-mfa-code-hint" className="hint">ستة أرقام من تطبيق التحقق. تأكد من ضبط وقت هاتفك تلقائيًا.</p>
          <p id="staff-mfa-code-error" className="field-validation-error" aria-live="polite">{visibleCodeError}</p>
        </div>
        <button className="button" type="submit" disabled={busy || Boolean(codeError)}>{operation === 'verify' ? 'جارٍ التحقق…' : enrollment ? 'تأكيد الربط والدخول' : 'تحقق وادخل إلى الإدارة'}</button>
        {enrollment && <button className="text-button" type="button" disabled={busy} onClick={() => void cancelPending([enrollment.id])}>{operation === 'cancel' ? 'جارٍ إلغاء الإعداد…' : 'إلغاء الإعداد غير المكتمل'}</button>}
      </form>
    </div>}
    <p id="staff-mfa-feedback" className="staff-auth-feedback" role="status" aria-live="polite" aria-atomic="true">{message}</p>
    <p className="staff-auth-help">إذا فقدت الوصول إلى تطبيق التحقق، تواصل مع مسؤول المنصة لاستعادة الوصول إلى حسابك.</p>
  </div>;
}
