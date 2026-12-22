'use client';
import { useActionState, useState } from 'react';
import { reviewTrainerProfile, type ReviewResult } from './actions';
import { REASON_MAX, REASON_MIN } from '@/lib/profile/input';
import { useSubmitConfirmation } from '@/components/ui/confirm-dialog';

export function ReviewControls({ revisionId }: { revisionId: string }) {
  const [state, action, pending] = useActionState<ReviewResult, FormData>(reviewTrainerProfile, {});
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const clean = reason.trim();
  const { guard, dialog } = useSubmitConfirmation();
  const reasonError = returning && clean.length > 0 && (clean.length < REASON_MIN || clean.length > REASON_MAX);
  if (state.message) return <p className="form-success" role="status">{state.message}</p>;
  return <form action={action} className="form-stack review-controls" aria-busy={pending} onSubmit={(event) => {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.value === 'approve') guard(event, { title: 'اعتماد تعديل الملف؟', lead: 'سيظهر الاسم والنبذة والتخصص المعدّلة للمتدربين في صفحات الدورات فورًا.', confirmLabel: 'اعتماد التعديل', tone: 'primary' });
  }}>
    <input type="hidden" name="revision_id" value={revisionId} />
    <div className="review-buttons">
      <button className="button" name="decision" value="approve" disabled={pending} formNoValidate>{pending ? 'جارٍ الحفظ…' : 'اعتماد'}</button>
      {!returning && <button type="button" className="button secondary" onClick={() => setReturning(true)} disabled={pending}>إعادة للتعديل</button>}
    </div>
    {returning && <>
      <label htmlFor={`reason-${revisionId}`}>ملاحظة للمدرب (اختياري)</label>
      <textarea id={`reason-${revisionId}`} name="reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} disabled={pending} aria-invalid={reasonError} aria-describedby={`reason-hint-${revisionId}`} />
      <p className="hint" id={`reason-hint-${revisionId}`}>اكتب ما يحتاج المدرب إلى تعديله إن أردت. إن تركتها فارغة يظهر له نص افتراضي. من {REASON_MIN.toLocaleString('ar-SA-u-nu-latn')} إلى {REASON_MAX.toLocaleString('ar-SA-u-nu-latn')} حرفًا.</p>
      <div className="review-buttons"><button className="button secondary" name="decision" value="return" disabled={pending || reasonError}>إرسال الإعادة</button>
        <button type="button" className="button secondary" onClick={() => { setReturning(false); setReason(''); }} disabled={pending}>تراجع</button></div>
    </>}
    {dialog}
    {state.error && <p className="form-error" role="alert">{state.error}</p>}
  </form>;
}
