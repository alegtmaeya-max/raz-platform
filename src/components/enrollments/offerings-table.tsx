import Link from 'next/link';
import { formatRange } from '@/lib/format/range';
import type { ReactNode } from 'react';
import { makkahDate } from '@/components/training/display';
import { PHASE_LABELS, REGISTRATION_LABELS } from '@/lib/enrollments/rules';
import type { DashboardRow } from '@/lib/enrollments/input';
import { count, formatNumber } from '@/lib/format/plural';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { DataTable, NameCell, RowLink, type Column } from '@/components/ui/data-table';
import { RowActions } from '@/components/ui/row-actions';
import { RegistrationCountdown } from './countdown';
import './enrollments.css';

const pct = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: 1 })}%`);
const REGISTRATION_TONE: Record<string, BadgeTone> = { open: 'success', full: 'info', not_open: 'warning', closed: 'neutral', unpublished: 'neutral' };

/** Ten ticks, one per 10% of the seats: filled ticks are teal, and sand once the offering is almost full (85% and over). */
export function OccupancyBar({ percent, label }: { percent: number | null; label: string }) {
  if (percent === null) return <span className="hint">—</span>;
  const width = Math.min(100, Math.max(0, percent));
  const filled = Math.round(width / 10);
  return <span className="occupancy"><span className="occupancy-bar" role="img" aria-label={`${label}: ${pct(percent)}`} data-level={percent >= 100 ? 'full' : percent >= 85 ? 'hot' : 'ok'}>
    {Array.from({ length: 10 }, (_, tick) => <i key={tick} className={tick < filled ? 'on' : undefined} />)}</span><strong className="num">{pct(percent)}</strong></span>;
}

/**
 * The offering table of the dashboard and of the course report: one row per offering, every figure already computed by the database.
 * Seven columns by default; «الأعمدة» (showAll) adds the phase, the enrolment breakdown and the certificates.
 */
export function OfferingsTable({ rows, serverNow, caption, courseColumn = true, showAll = false, footer, selectable = false }: { rows: DashboardRow[]; serverNow: string; caption: string; courseColumn?: boolean; showAll?: boolean; footer?: ReactNode; selectable?: boolean }) {
  const columns: Column<DashboardRow>[] = [
    // Ticks belong to the form of the bulk bar (package 15هـ-4ب); they work without script and the bar counts them.
    ...(selectable ? [{ key: 'select', label: 'تحديد', hideLabel: true, className: 'bulk-select', cell: (r: DashboardRow) =>
      <label className="bulk-tick"><input type="checkbox" name="offering" value={r.id} form="bulk-offerings" /><span className="visually-hidden">تحديد دفعة {r.course_title}</span></label> }] : []),
    ...(courseColumn ? [{ key: 'course', label: 'الدورة', cell: (r: DashboardRow) => <NameCell
      primary={<RowLink href={`/admin/enrollments/${r.id}`}>{r.course_title}</RowLink>} secondary={r.trainers || 'لا مدرب'} /> }] : []),
    { key: 'when', label: 'الموعد', cell: r => <span className="num">{formatRange(r.starts_at, r.ends_at)}</span> },
    ...(showAll ? [{ key: 'phase', label: 'الحالة', cell: (r: DashboardRow) => PHASE_LABELS[r.phase] ?? r.phase }] : []),
    { key: 'registration', label: 'التسجيل', cell: r => <div className="ui-name"><span><Badge tone={REGISTRATION_TONE[r.registration_state] ?? 'neutral'}>{REGISTRATION_LABELS[r.registration_state]}</Badge></span>
      {(r.registration_state === 'open' || r.registration_state === 'not_open') && <RegistrationCountdown serverNow={serverNow} status={r.status} opens={r.registration_opens_at} closes={r.registration_closes_at} capacity={r.capacity} occupied={r.occupied} />}</div> },
    { key: 'seats', label: 'المقاعد', cell: r => <div className="ui-name"><OccupancyBar percent={r.occupancy_percent} label="نسبة الإشغال" /><span className="num">{formatNumber(r.occupied)} من {formatNumber(r.capacity)}</span></div> },
    ...(showAll ? [{ key: 'enrolled', label: 'المسجلون', cell: (r: DashboardRow) => <NameCell primary={<span className="num">نشط {formatNumber(r.active)}، مكتمل {formatNumber(r.completed)}، ملغى {formatNumber(r.cancelled)}</span>} secondary={r.pending > 0 ? `بانتظار التأكيد ${formatNumber(r.pending)}` : undefined} /> }] : []),
    { key: 'attendance', label: 'الحضور', cell: r => <NameCell primary={<span className="num">{r.sessions_delivered > 0 && r.attendance_percent !== null ? `الحضور ${pct(r.attendance_percent)}` : '—'}</span>}
      secondary={r.sessions_total > 0 ? `قُدّمت ${formatNumber(r.sessions_delivered)} من ${count(r.sessions_total, 'session')}` : 'لا جلسات بعد'} /> },
    ...(showAll ? [{ key: 'certificates', label: 'الشهادات', align: 'end' as const, cell: (r: DashboardRow) => <span className="num">{formatNumber(r.certificates)}</span> }] : []),
    { key: 'actions', label: 'الإجراءات', hideLabel: true, align: 'end', cell: r => <RowActions more={<>
      {courseColumn && <Link prefetch={false} href={`/admin/training/offerings/${r.id}`}>إدارة الدفعة</Link>}
      <Link prefetch={false} href={`/admin/enrollments/${r.id}/print`}>نسخة للطباعة</Link></>}>
      <ButtonLink variant="ghost" size="sm" href={`/admin/enrollments/${r.id}`}>تقرير الدفعة</ButtonLink></RowActions> },
  ];
  return <DataTable caption={caption} columns={columns} rows={rows} rowKey={r => r.id} footer={footer} />;
}
