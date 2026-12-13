import { requireStaff } from '@/lib/access/server';
import { DELIVERY_LABELS, type OfferingDeliveries } from '@/lib/product/delivery';
import { CorrectDeliveryForm, EndSessionForm, StartSessionForm } from './session-delivery-controls';

const stamp = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-arab', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });
const when = (value: string | null) => value ? stamp.format(new Date(value)) : '—';

/**
 * «تنفيذ الجلسات»: the proof that each session took place. The trainer assigned to the offering starts and ends it (the database
 * checks the 15-minute window and the assignment); administration sees the same table and may correct a record with a reason.
 */
export async function SessionDeliveries({ offering, portal }: { offering: string; portal: 'admin' | 'trainer' }) {
  const { db } = await requireStaff(portal === 'admin' ? 'learning.manage' : 'trainer.portal');
  const { data, error } = await db.rpc('offering_deliveries', { target_offering: offering });
  if (error || !data || !Array.isArray(data.sessions)) return <section className="panel product-shell"><h2>تنفيذ الجلسات</h2><p role="alert" className="product-error">تعذر تحميل حالة الجلسات الآن. حدّث الصفحة وحاول مجددًا.</p></section>;
  const value = data as OfferingDeliveries;
  return <section className="panel product-shell" aria-labelledby="deliveries-heading">
    <div className="product-panel-heading"><div><h2 id="deliveries-heading">تنفيذ الجلسات</h2>
      <p className="hint">يبدأ المدرب كل جلسة من قبل موعدها بـ ١٥ دقيقة ويُنهيها عند انتهائها. الأوقات المسجّلة من ساعة الخادم وبتوقيت مكة.</p></div></div>
    {value.sessions.length ? <ol className="product-list">{value.sessions.map(session => <li key={session.id} className="product-card" data-delivery-status={session.status}>
      <div className="product-panel-heading"><div><h3>{session.title}</h3><p className="hint">{when(session.starts_at)} — {when(session.ends_at)}</p></div>
        <strong className={`delivery-badge delivery-${session.status}`}>{DELIVERY_LABELS[session.status]}</strong></div>
      {session.started_at && <p>بدأها {session.trainer_name ?? 'المدرب'} في {when(session.started_at)}{session.ended_at ? ` وأنهاها في ${when(session.ended_at)}` : ''}.</p>}
      {session.ended_early && <p className="notice">أُنهيت قبل موعدها المجدول{session.end_note ? `: ${session.end_note}` : '.'}</p>}
      {session.status === 'not_delivered' && <p className="notice">انتهى وقت هذه الجلسة دون تسجيل بدء. على الإدارة مراجعتها.</p>}
      {session.can_start && <StartSessionForm offering={offering} session={session} />}
      {session.can_end && <EndSessionForm offering={offering} session={session} now={value.now} />}
      {value.can_correct && portal === 'admin' && <details><summary>تصحيح السجل</summary><CorrectDeliveryForm offering={offering} session={session} trainers={value.trainers} /></details>}
    </li>)}</ol> : <p>لا توجد جلسات مجدولة لهذه الدفعة.</p>}
  </section>;
}
