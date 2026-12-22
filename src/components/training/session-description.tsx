'use client';
import { useActionState } from 'react';
import { saveSessionDescription } from '@/lib/training/content-actions';
import type { ProductResult } from '@/lib/product/types';

/** A short public description for one session, shown under its title in the course program. */
export function SessionDescription({ sessionId, offeringId, value }: { sessionId: string; offeringId: string; value: string }) {
  const [state, action, pending] = useActionState<ProductResult, FormData>(saveSessionDescription, {});
  const id = `session-description-${sessionId}`;
  return <details className="training-edit"><summary>{value ? 'وصف الجلسة' : 'إضافة وصف للجلسة'}</summary>
    <form action={action} className="form-stack" aria-busy={pending}>
      <input type="hidden" name="session_id" value={sessionId} /><input type="hidden" name="offering_id" value={offeringId} />
      <label htmlFor={id}>وصف قصير يظهر في صفحة الدورة (اختياري)</label>
      <textarea id={id} name="description" defaultValue={value} maxLength={300} rows={3} disabled={pending} />
      <button className="button secondary" disabled={pending}>{pending ? 'جارٍ الحفظ…' : 'حفظ الوصف'}</button>
      <div role="status" aria-live="polite">{state.error && <p className="form-error">{state.error}</p>}{state.message && <p>{state.message}</p>}</div>
    </form></details>;
}
