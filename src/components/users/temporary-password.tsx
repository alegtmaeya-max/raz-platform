'use client';
import { useState } from 'react';

/** Shown once, right after the Edge Function returns it. It lives only in this component's props. */
export function TemporaryPassword({ password, email }: { password: string; email?: string }) {
  const [copied, setCopied] = useState<'yes' | 'no' | ''>('');
  async function copy() {
    try { await navigator.clipboard.writeText(password); setCopied('yes'); } catch { setCopied('no'); }
  }
  return <div className="user-password" role="status" aria-live="polite">
    <p><strong>كلمة المرور المؤقتة</strong>{email && <> للحساب <bdi>{email}</bdi></>}</p>
    <code dir="ltr" className="user-password-value">{password}</code>
    <div className="actions"><button type="button" className="button" onClick={copy}>نسخ كلمة المرور</button></div>
    {copied === 'yes' && <p>تم النسخ.</p>}
    {copied === 'no' && <p className="form-error">تعذر النسخ تلقائيًا؛ حدّد الكلمة وانسخها يدويًا.</p>}
    <p className="hint">تظهر هذه الكلمة مرة واحدة فقط ولا يحتفظ بها النظام. سلّمها لصاحب الحساب بوسيلة آمنة؛ سيُطلب منه تغييرها عند أول دخول.</p>
  </div>;
}
