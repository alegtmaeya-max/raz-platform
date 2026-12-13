import Link from 'next/link';
import { makkahDate } from '@/components/training/display';
import { PHASE_LABELS, REGISTRATION_LABELS } from '@/lib/enrollments/rules';
import type { DashboardRow } from '@/lib/enrollments/input';
import { RegistrationCountdown } from './countdown';
import './enrollments.css';

const n = (value: number) => value.toLocaleString('ar-SA');
const pct = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('ar-SA', { maximumFractionDigits: 1 })}٪`);

export function OccupancyBar({ percent, label }: { percent: number | null; label: string }) {
  if (percent === null) return <span className="hint">—</span>;
  const width = Math.min(100, Math.max(0, percent));
  return <span className="occupancy"><span className="occupancy-bar" role="img" aria-label={`${label}: ${pct(percent)}`}><span style={{ inlineSize: `${width}%` }} data-level={percent >= 100 ? 'full' : percent >= 50 ? 'mid' : 'low'} /></span><strong>{pct(percent)}</strong></span>;
}

/** The offering table of the dashboard and of the course report: one row per offering, every figure already computed by the database. */
export function OfferingsTable({ rows, serverNow, caption, courseColumn = true }: { rows: DashboardRow[]; serverNow: string; caption: string; courseColumn?: boolean }) {
  return <div className="enrollment-table-wrap"><table className="enrollment-table">
    <caption className="visually-hidden">{caption}</caption>
    <thead><tr>{courseColumn && <th scope="col">الدورة</th>}<th scope="col">المدرب</th><th scope="col">الموعد</th><th scope="col">الحالة</th><th scope="col">المقاعد</th><th scope="col">الإشغال</th>
      <th scope="col">حالة التسجيل</th><th scope="col">المسجلون</th><th scope="col">الجلسات</th><th scope="col">متوسط الحضور</th><th scope="col">الشهادات</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.id} data-registration={r.registration_state}>
      {courseColumn && <th scope="row" data-label="الدورة"><div className="cell-links"><Link className="cell-link" href={`/admin/enrollments/${r.id}`}>{r.course_title}</Link>
        <Link className="cell-link cell-link-sub" href={`/admin/training/offerings/${r.id}`}>إدارة الدفعة</Link></div></th>}
      <td data-label="المدرب">{r.trainers || <span className="hint">لا مدرب</span>}</td>
      <td data-label="الموعد"><div className="cell-links"><span>{makkahDate(r.starts_at)}</span><span className="hint">إلى {makkahDate(r.ends_at)}</span>{!courseColumn && <Link className="cell-link cell-link-sub" href={`/admin/enrollments/${r.id}`}>تقرير الدفعة</Link>}</div></td>
      <td data-label="الحالة">{PHASE_LABELS[r.phase] ?? r.phase}</td>
      <td data-label="المقاعد">{n(r.capacity)} / {n(r.occupied)} / {n(r.remaining)}<br /><span className="hint">السعة / المشغول / المتبقي</span></td>
      <td data-label="الإشغال"><OccupancyBar percent={r.occupancy_percent} label="نسبة الإشغال" /></td>
      <td data-label="حالة التسجيل"><strong className={`registration-badge registration-${r.registration_state}`}>{REGISTRATION_LABELS[r.registration_state]}</strong><br />
        {(r.registration_state === 'open' || r.registration_state === 'not_open') && <RegistrationCountdown serverNow={serverNow} status={r.status} opens={r.registration_opens_at} closes={r.registration_closes_at} capacity={r.capacity} occupied={r.occupied} />}</td>
      <td data-label="المسجلون">نشط {n(r.active)} · مكتمل {n(r.completed)} · ملغى {n(r.cancelled)}{r.pending > 0 && <><br /><span className="hint">بانتظار التأكيد {n(r.pending)}</span></>}</td>
      <td data-label="الجلسات">{n(r.sessions_delivered)} من {n(r.sessions_total)}</td>
      <td data-label="متوسط الحضور">{pct(r.attendance_percent)}</td>
      <td data-label="الشهادات">{n(r.certificates)}</td>
    </tr>)}</tbody></table></div>;
}
