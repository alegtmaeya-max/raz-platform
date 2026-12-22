import { requireStaff } from '@/lib/access/server';
import { groupTrainerOfferings, type TrainerOffering } from '@/lib/training/trainer-view';
import { TrainerOfferingCard } from '@/components/trainer/offering-card';
export default async function TrainerHome() {
  const { db } = await requireStaff('trainer.portal');
  const { data, error } = await db.rpc('training_my_offerings');
  if (error || !Array.isArray(data)) throw new Error('Assigned offerings could not be loaded');
  const { live, upcoming, past } = groupTrainerOfferings(data as TrainerOffering[]);
  return <>
    <div className="page-heading"><span className="eyebrow">جدول التدريب</span><h1>دفعاتي</h1><p>الدفعات التي أسندتها إليك إدارة التدريب.</p></div>
    {data.length === 0 && <section className="empty"><h2>لا توجد دفعات مسندة إليك</h2><p>ستظهر هنا دفعاتك عند تعيينك من إدارة التدريب.</p></section>}
    {live.length > 0 && <section className="trainer-group" aria-labelledby="trainer-live"><h2 id="trainer-live">جارية الآن <span className="trainer-count">{live.length}</span></h2><div className="trainer-cards">{live.map(row => <TrainerOfferingCard key={row.id} row={row} tone="live" />)}</div></section>}
    {upcoming.length > 0 && <section className="trainer-group" aria-labelledby="trainer-upcoming"><h2 id="trainer-upcoming">قادمة <span className="trainer-count">{upcoming.length}</span></h2><div className="trainer-cards">{upcoming.map(row => <TrainerOfferingCard key={row.id} row={row} tone="upcoming" />)}</div></section>}
    {past.length > 0 && <details className="trainer-group trainer-past"><summary>منتهية أو مؤرشفة <span className="trainer-count">{past.length}</span></summary><div className="trainer-cards">{past.map(row => <TrainerOfferingCard key={row.id} row={row} tone="past" />)}</div></details>}
  </>;
}
