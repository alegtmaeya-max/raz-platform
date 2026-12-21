import Link from 'next/link';
import { count } from '@/lib/format/plural';
import { EmptyCell } from '@/components/ui/data-table';
import { formatRange } from '@/lib/format/range';
import { makkahDate } from '@/components/training/display';
import { ENROLLMENT_LABELS } from '@/lib/learners/input';
import { REASON_LABELS, type OfferingReport } from '@/lib/enrollments/input';
import { PHASE_LABELS, REGISTRATION_LABELS } from '@/lib/enrollments/rules';
import { OccupancyBar } from './offerings-table';
import './enrollments.css';

const n = (value: number) => value.toLocaleString('ar-SA-u-nu-latn');
const pct = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: 1 })}%`);
const dayLabel = (value: string) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));

/** Registrations per day since registration opened: bars in SVG, and the same numbers as a table for screen readers and print. */
function Curve({ curve }: { curve: OfferingReport['curve'] }) {
  if (!curve.length) return <p>لا تسجيلات بعد.</p>;
  const max = Math.max(1, ...curve.map(point => point.count)), width = 640, height = 160, gap = curve.length > 120 ? 0 : 1;
  const bar = width / curve.length;
  const total = curve.reduce((sum, point) => sum + point.count, 0);
  return <>
    <svg className="report-curve" viewBox={`0 0 ${width} ${height + 20}`} role="img" aria-label={`منحنى التسجيلات اليومي: ${count(total, 'enrollment')} خلال ${n(curve.length)} يومًا، وأعلى يوم ${n(max)}`}>
      {curve.map((point, index) => { const h = (point.count / max) * height; return <rect key={point.day} x={width - (index + 1) * bar} y={height - h} width={Math.max(1, bar - gap)} height={Math.max(point.count ? 1 : 0, h)} fill="#175cd3"><title>{`${dayLabel(point.day)}: ${n(point.count)}`}</title></rect>; })}
      <line x1="0" x2={width} y1={height} y2={height} stroke="#98a2b3" />
      <text x={width} y={height + 14} textAnchor="end" fontSize="14" fill="#475467">{dayLabel(curve[0].day)}</text>
      <text x="0" y={height + 14} textAnchor="start" fontSize="14" fill="#475467">{dayLabel(curve[curve.length - 1].day)}</text>
    </svg>
    <details className="no-print"><summary>الأرقام اليومية</summary><table className="report-roster"><thead><tr><th scope="col">اليوم</th><th scope="col">التسجيلات</th></tr></thead>
      <tbody>{curve.filter(point => point.count > 0).map(point => <tr key={point.day}><td>{dayLabel(point.day)}</td><td>{n(point.count)}</td></tr>)}</tbody></table></details></>;
}

export function ReportView({ report, printed }: { report: OfferingReport; printed?: string }) {
  const { offering: o, summary: s } = report;
  const total = s.pending + s.active + s.completed + s.cancelled;
  const activityPct = (done: number, expected: number) => (expected > 0 ? Math.round((1000 * done) / expected) / 10 : null);
  return <div className={printed ? 'report-print' : undefined}>
    <ul className="report-meta" aria-label="بيانات الدفعة">
      <li>المدرب: <strong>{o.trainers || 'لا مدرب'}</strong></li><li>الموعد: {formatRange(o.starts_at, o.ends_at)}</li>
      <li>الحالة: {PHASE_LABELS[o.phase]}</li><li>التسجيل: {REGISTRATION_LABELS[o.registration_state]}{o.registration_closes_at ? ` (يُغلق ${makkahDate(o.registration_closes_at)})` : ''}</li>
      <li>الجلسات المقدَّمة: {n(o.sessions_delivered)} من {n(o.sessions_total)}</li>
      {printed && <li>تاريخ الطباعة: {makkahDate(printed)}</li>}
    </ul>
    <section aria-labelledby="report-summary-heading"><h2 id="report-summary-heading">الملخص</h2>
      <div className="report-summary">
        <div className="enrollment-card"><span>الإشغال</span><OccupancyBar percent={o.occupancy_percent} label="نسبة الإشغال" /><span>{n(o.occupied)} من {n(o.capacity)}، المتبقي {n(o.remaining)}</span></div>
        <div className="enrollment-card"><span>المسجلون حسب الحالة</span><strong>{n(total)}</strong><span>نشط {n(s.active)}، مكتمل {n(s.completed)}، ملغى {n(s.cancelled)}{s.pending > 0 ? `، بانتظار ${n(s.pending)}` : ''}</span></div>
        <div className="enrollment-card"><span>نسبة الحضور العامة</span><strong>{pct(s.attendance_percent)}</strong><span>على الجلسات المنتهية</span></div>
        <div className="enrollment-card"><span>الواجبات المنجزة</span><strong>{s.assignments_total ? pct(activityPct(s.assignments_done, s.assignments_expected)) : '—'}</strong><span>{n(s.assignments_done)} من {n(s.assignments_expected)} ({n(s.assignments_total)} واجبًا)</span></div>
        <div className="enrollment-card"><span>الاختبارات المنجزة</span><strong>{s.assessments_total ? pct(activityPct(s.assessments_done, s.assessments_expected)) : '—'}</strong><span>{n(s.assessments_done)} من {n(s.assessments_expected)} ({n(s.assessments_total)} اختبارًا)</span></div>
        <div className="enrollment-card"><span>الشهادات</span><strong>{n(s.certificates_issued)}</strong><span>صادرة، والمؤهلون {n(s.eligible)}</span></div>
        <div className="enrollment-card"><span>متوسط تقييم التجربة</span><strong>{s.rating_average === null || !s.rating_responses ? '—' : `${s.rating_average.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: 1 })} / 5`}</strong><span>{s.rating_responses ? `(${count(s.rating_responses, 'rating')})` : 'لا تقييمات بعد'}</span></div>
      </div></section>
    <section aria-labelledby="report-curve-heading"><h2 id="report-curve-heading">التسجيلات اليومية منذ فتح التسجيل</h2><Curve curve={report.curve} /></section>
    <section aria-labelledby="report-roster-heading"><h2 id="report-roster-heading">كشف المسجلين</h2>
      {report.roster_truncated && <p className="notice" role="note">الكشف مقتطع عند {n(report.roster.length)} صفًّا.</p>}
      {report.roster.length === 0 ? <p>لا مسجلين في هذه الدفعة.</p> : <div className="enrollment-table-wrap"><table className="report-roster">
        <thead><tr><th scope="col">الاسم</th><th scope="col">البريد</th><th scope="col">الجوال</th><th scope="col">التسجيل</th><th scope="col">الحالة</th><th scope="col">الحضور</th>
          <th scope="col" title="الواجبات المسلَّمة (بانتظار التصحيح أو مقبولة) من واجبات الدفعة">الواجبات</th><th scope="col" title="الاختبارات المنتهية (نجح أو لم ينجح) من اختبارات الدفعة">الاختبارات</th><th scope="col" title="تُحكم الأهلية بعد انتهاء الدفعة؛ قبل ذلك «قيد الدراسة»">الأهلية للشهادة</th><th scope="col">الشهادة</th></tr></thead>
        <tbody>{report.roster.map(r => <tr key={r.enrollment_id}>
          <th scope="row">{printed ? (r.full_name || 'دون اسم') : <Link className="user-link" href={`/admin/learners/${r.learner_id}`}>{r.full_name || 'دون اسم'}</Link>}</th>
          <td>{r.email ? <bdi>{r.email}</bdi> : <EmptyCell reason="لا بريد" />}</td><td>{r.phone ? <bdi>{r.phone}</bdi> : <EmptyCell reason="لا رقم جوال" />}</td><td>{makkahDate(r.created_at)}</td>
          <td>{ENROLLMENT_LABELS[r.status] ?? r.status}</td><td>{r.attendance_percent === null ? <EmptyCell reason="لا جلسات منتهية بعد" /> : pct(r.attendance_percent)}</td>
          <td>{s.assignments_total ? `${n(r.assignments_done)} من ${n(s.assignments_total)}` : <EmptyCell reason="لا واجبات في الدفعة" />}</td><td>{s.assessments_total ? `${n(r.assessments_done)} من ${n(s.assessments_total)}` : <EmptyCell reason="لا اختبارات في الدفعة" />}</td>
          <td>{r.eligible ? <span className="text-success">مؤهل</span> : o.phase !== 'ended' ? 'قيد الدراسة' : <>غير مؤهل<br /><span className="hint">{r.reasons.map(code => REASON_LABELS[code] ?? code).join('، ')}</span></>}</td>
          <td>{r.certificate ? <>صادرة {makkahDate(r.certificate.issued_at)}</> : <EmptyCell reason="لم تصدر شهادة" />}</td></tr>)}</tbody></table></div>}
    </section></div>;
}
