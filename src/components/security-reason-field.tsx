'use client';

import { useEffect, useState } from 'react';
import { securityReasonError } from '@/lib/auth-field-validation';
import './field-validation.css';

export function SecurityReasonField({ id, value, onChange, disabled, label = 'سبب الإجراء', hint, resetKey }: {
  id: string; value: string; onChange: (value: string) => void; disabled?: boolean; label?: string; hint: string; resetKey?: unknown;
}) {
  const [touched, setTouched] = useState(false);
  useEffect(() => { setTouched(false); }, [resetKey]);
  const error = securityReasonError(value);
  const visibleError = (touched || value.length > 0) ? error : null;
  return <>
    <label htmlFor={id}>{label}</label>
    <textarea id={id} className="validated-input" name="reason" required minLength={8} maxLength={500} value={value}
      onChange={event => onChange(event.target.value)} onBlur={() => setTouched(true)} disabled={disabled}
      aria-invalid={Boolean(visibleError)} aria-describedby={`${id}-hint ${id}-count ${id}-error`} />
    <p className="hint" id={`${id}-hint`}>{hint}</p>
    <p className="hint" id={`${id}-count`}>{value.trim().length} من 500 حرف؛ الحد الأدنى 8 أحرف دون المسافات في البداية والنهاية.</p>
    <p className="field-validation-error" id={`${id}-error`} aria-live="polite">{visibleError}</p>
  </>;
}
