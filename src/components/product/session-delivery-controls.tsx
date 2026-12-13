'use client';
import { ActionForm } from './action-form';
import { correctDelivery, endSession, startSession } from '@/lib/product/delivery-actions';
import type { SessionDelivery } from '@/lib/product/delivery';

const hidden = (offering: string, session: string) => <><input type="hidden" name="offering_id" value={offering} /><input type="hidden" name="session_id" value={session} /></>;
const makkahLocal = (value: string | null) => value ? new Date(Date.parse(value) + 3 * 3_600_000).toISOString().slice(0, 16) : '';

export function StartSessionForm({ offering, session }: { offering: string; session: SessionDelivery }) {
  return <ActionForm action={startSession} label="بدء الجلسة">{hidden(offering, session.id)}<p className="hint">يُسجَّل وقت البدء من ساعة الخادم عند الضغط.</p></ActionForm>;
}

/** Ending before the scheduled end asks for an explicit confirmation and an optional short reason. */
export function EndSessionForm({ offering, session, now }: { offering: string; session: SessionDelivery; now: string }) {
  const early = Date.parse(now) < Date.parse(session.ends_at);
  return <ActionForm action={endSession} label={early ? 'إنهاء الجلسة قبل موعدها' : 'إنهاء الجلسة'}>
    {hidden(offering, session.id)}
    {early && <>
      <p role="note" className="notice">موعد نهاية الجلسة لم يحن بعد. إنهاؤها الآن يُسجَّل «انتهت مبكرًا»، ويُحتسب الحضور من بدايتها المجدولة حتى وقت الإنهاء الفعلي. لا يمكنك إعادة فتحها بعد الإنهاء.</p>
      <label className="product-check"><input type="checkbox" name="confirm_early" required />أؤكد إنهاء الجلسة قبل موعدها</label>
      <label>سبب الإنهاء المبكر (اختياري)<textarea name="note" maxLength={300} rows={2} /></label>
    </>}
  </ActionForm>;
}

/** Administration only: correct (or record) what happened, with a reason. Every version stays in the history. */
export function CorrectDeliveryForm({ offering, session, trainers }: { offering: string; session: SessionDelivery; trainers: Array<{ id: string; name: string }> }) {
  return <ActionForm action={correctDelivery} label="حفظ التصحيح">
    {hidden(offering, session.id)}
    <label>وقت البدء الفعلي (بتوقيت مكة)<input type="datetime-local" name="started_at" required defaultValue={makkahLocal(session.started_at ?? session.starts_at)} /></label>
    <label>وقت الإنهاء الفعلي (اتركه فارغًا إن كانت الجلسة لم تنتهِ)<input type="datetime-local" name="ended_at" defaultValue={makkahLocal(session.ended_at)} /></label>
    {session.status === 'not_delivered' && <label>المدرب الذي قدّم الجلسة<select name="trainer_id" required defaultValue="">
      <option value="" disabled>اختر المدرب</option>{trainers.map(trainer => <option key={trainer.id} value={trainer.id}>{trainer.name}</option>)}</select></label>}
    <label>ملاحظة الإنهاء المبكر (اختيارية)<textarea name="note" maxLength={300} rows={2} defaultValue={session.end_note ?? ''} /></label>
    <label>سبب التصحيح (يُسجَّل)<textarea name="reason" required minLength={3} maxLength={500} rows={2} /></label>
  </ActionForm>;
}
