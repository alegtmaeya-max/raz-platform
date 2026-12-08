'use client';
import { useState } from 'react';

/** Copies a text (a verification code or link) and says so in words, for screen readers too. */
export function CopyButton({ text, label, done }: { text: string; label: string; done: string }) {
  const [message, setMessage] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(text); setMessage(done); } catch { setMessage('تعذر النسخ. حدد النص ثم انسخه يدويًا.'); }
    window.setTimeout(() => setMessage(''), 4000);
  }
  return <span className="copy-button"><button type="button" className="button secondary" onClick={copy}>{label}</button><span role="status">{message}</span></span>;
}
