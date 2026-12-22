import { requireStaff } from '@/lib/access/server';
import { count } from '@/lib/format/plural';
import { ENROLLMENT_LABELS, filterRoster, type Roster } from '@/lib/product/delivery';
import { numberAr, percentAr } from '@/lib/product/results';

/** «المتدربون المسجلون»: the roster of the trainer's own offering. The database refuses everyone but the assigned trainer, so others get nothing. */
export async function TrainerRoster({ offering, query }: { offering: string; query: string }) {
  const { db } = await requireStaff('trainer.portal');
  const { data, error } = await db.rpc('trainer_roster', { target_offering: offering });
  if (error?.code === '42501') return null;
  if (error || !data || !Array.isArray(data.rows)) return <section className="panel product-shell"><h2>المتدربون المسجلون</h2><p role="alert" className="product-error">تعذر تحميل كشف المتدربين الآن. حدّث الصفحة وحاول مجددًا.</p></section>;
  const roster = data as Roster, rows = filterRoster(roster.rows, query);
  return <section className="panel product-shell" aria-labelledby="roster-heading">
    <div className="product-panel-heading"><div><h2 id="roster-heading">المتدربون المسجلون</h2>
      <p className="hint">{count(roster.rows.length, 'learner')}. نسبة الحضور محسوبة على الجلسات المنتهية حتى الآن.</p></div>
      <a className="button secondary" href={`/trainer/offerings/${offering}/roster/export`}>تنزيل الكشف (CSV)</a></div>
    <p className="notice">تظهر لك بيانات التواصل لأنك مدرب هذه الدفعة، وتُستخدم لأغراض التدريب وحدها. يُسجَّل كل تنزيل للكشف في سجل التدقيق.</p>
    <form method="get" className="product-filter" role="search" aria-label="بحث في المتدربين">
      <label>بحث بالاسم أو البريد أو الجوال<input type="search" name="q" defaultValue={query} maxLength={80} /></label>
      <button className="button secondary" type="submit">بحث</button>
    </form>
    {rows.length ? <div className="product-table-wrap" tabIndex={0} role="region" aria-label="جدول، مرّر أفقيًا لرؤية بقية الأعمدة"><table className="product-table"><caption className="visually-hidden">المتدربون المسجلون في الدفعة</caption>
      <thead><tr><th scope="col">المتدرب</th><th scope="col">البريد الإلكتروني</th><th scope="col">الجوال</th><th scope="col">حالة التسجيل</th><th scope="col">الحضور حتى الآن</th>
        <th scope="col">واجبات منجزة (من {numberAr(roster.assignments_total)})</th><th scope="col">اختبارات منجزة (من {numberAr(roster.assessments_total)})</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.enrollment_id}><th scope="row">{row.full_name || 'متدرب'}</th><td dir="ltr">{row.email ?? '—'}</td><td dir="ltr">{row.phone ?? '—'}</td>
        <td>{ENROLLMENT_LABELS[row.status] ?? row.status}</td><td>{row.attendance_percent === null ? '—' : percentAr(Number(row.attendance_percent))}</td>
        <td>{numberAr(row.assignments_done)}</td><td>{numberAr(row.assessments_done)}</td></tr>)}</tbody></table></div>
      : <p>{roster.rows.length ? 'لا يوجد متدرب يطابق البحث.' : 'لا يوجد متدربون مسجلون في هذه الدفعة بعد.'}</p>}
  </section>;
}
