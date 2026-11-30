import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { STATUS_LABELS, type TrainingStatus } from '@/lib/training/types';
type Assigned = { id: string; course_title: string; starts_at: string; ends_at: string; status: TrainingStatus };
export default async function TrainerHome() {
  const { db } = await requireStaff('trainer.portal');
  const { data, error } = await db.rpc('training_my_offerings');
  if (error || !Array.isArray(data)) throw new Error('Assigned offerings could not be loaded');
  return <><div className="page-heading"><span className="eyebrow">جدول التدريب</span><h1>دفعاتي</h1><p>الدفعات التي أسندتها إليك إدارة التدريب.</p></div>{data.length ? <div className="workspace-cards">{(data as Assigned[]).map(row => <article className="panel" key={row.id}><span className="role-badge">{STATUS_LABELS[row.status]}</span><h2>{row.course_title}</h2><p>{new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(new Date(row.starts_at))} — بتوقيت مكة</p><div className="actions"><Link className="button" href={`/trainer/offerings/${row.id}`}>تفاصيل الدفعة والجلسات</Link></div></article>)}</div> : <section className="empty"><h2>لا توجد دفعات مسندة إليك</h2><p>ستظهر هنا دفعاتك عند تعيينك من إدارة التدريب.</p></section>}</>;
}
