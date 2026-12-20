import { requireStaff } from '@/lib/access/server';
import { makkahDate } from '@/components/training/display';
import { formatNumber } from '@/lib/format/plural';
import { parseTrainersSearch, trainersHref } from '@/lib/reports/input';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { DataTable, ListFooter, NameCell, RowLink, type Column } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
export const metadata = { title: 'تقرير المدربين' };
export const dynamic = 'force-dynamic';

type OfferingRow = { offering_id: string; course_title: string; starts_at: string; ends_at: string; sessions_delivered: number; sessions_undelivered: number; sessions_not_ended: number;
  attendance_percent: number | null; rating_average: number | null; rating_count: number; pending: number; oldest_pending: string | null };
type Trainer = { user_id: string; display_name: string; active: boolean; offerings: number; running: number; delivered: number; undelivered: number; not_ended: number;
  attendance_percent: number | null; rating_average: number | null; rating_count: number; pending: number; oldest_pending: string | null; offering_rows: OfferingRow[] };
type Result = { trainers: Trainer[]; total: number; truncated: boolean; options: Array<{ id: string; name: string }> };
type Flat = OfferingRow & { trainer_id: string; trainer_name: string };

const pct = (value: number | null) => value == null ? <span className="hint">لا بيانات</span> : <span className="num">{formatNumber(value)}٪</span>;
const rating = (average: number | null, count: number) => average == null ? <span className="hint">لا تقييمات</span>
  : <span className="num">{formatNumber(average)} من ٥<small className="ui-sub">{formatNumber(count)} {count === 1 ? 'رد' : 'ردود'}</small></span>;
const sessions = (r: { delivered: number; undelivered: number; not_ended: number }) => <span className="ui-stack">
  <span className="num">قُدّمت {formatNumber(r.delivered)}</span>
  <span className="num">{r.undelivered > 0 ? <Badge tone="warning">لم تُقدَّم {formatNumber(r.undelivered)}</Badge> : `لم تُقدَّم ${formatNumber(0)}`}</span>
  {r.not_ended > 0 && <span className="num"><Badge tone="warning">بلا إنهاء {formatNumber(r.not_ended)}</Badge></span>}</span>;

export default async function TrainersReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db } = await requireStaff('training.manage');
  const search = parseTrainersSearch(await searchParams);
  const { data, error } = await db.rpc('trainers_report', { from_date: search.from, to_date: search.to, trainer_filter: search.trainer || null, include_idle: search.idle });
  const result = data as Result | null;
  if (error || !result || !Array.isArray(result.trainers)) throw new Error('Trainers report could not be loaded');
  const flat: Flat[] = result.trainers.flatMap(t => t.offering_rows.map(o => ({ ...o, trainer_id: t.user_id, trainer_name: t.display_name })));

  const summary: Column<Trainer>[] = [
    { key: 'name', label: 'المدرب', cell: t => <NameCell primary={t.display_name} secondary={!t.active ? <Badge tone="neutral">غير نشط</Badge> : undefined} /> },
    { key: 'offerings', label: 'الدفعات في الفترة', align: 'end', cell: t => <span className="num">{formatNumber(t.offerings)}<small className="ui-sub">{formatNumber(t.running)} منها جارية</small></span> },
    { key: 'sessions', label: 'الجلسات المنتهية في الفترة', cell: t => sessions(t) },
    { key: 'attendance', label: 'حضور متدربي دفعاته حتى نهاية الفترة', align: 'end', cell: t => pct(t.attendance_percent) },
    { key: 'rating', label: 'متوسط التقييم', align: 'end', cell: t => rating(t.rating_average, t.rating_count) },
    { key: 'pending', label: 'بانتظار التصحيح الآن', align: 'end', cell: t => t.pending ? <span className="num">{formatNumber(t.pending)}{t.oldest_pending && <small className="ui-sub">الأقدم {makkahDate(t.oldest_pending)}</small>}</span> : <span className="num">{formatNumber(0)}</span> },
  ];
  const detail: Column<Flat>[] = [
    { key: 'trainer', label: 'المدرب', cell: o => o.trainer_name },
    { key: 'course', label: 'الدفعة', cell: o => <NameCell primary={<RowLink href={`/admin/training/offerings/${o.offering_id}?tab=learners`}>{o.course_title}</RowLink>} secondary={<span className="num">{makkahDate(o.starts_at)}</span>} /> },
    { key: 'sessions', label: 'الجلسات', cell: o => sessions({ delivered: o.sessions_delivered, undelivered: o.sessions_undelivered, not_ended: o.sessions_not_ended }) },
    { key: 'attendance', label: 'الحضور', align: 'end', cell: o => pct(o.attendance_percent) },
    { key: 'rating', label: 'التقييم', align: 'end', cell: o => rating(o.rating_average, o.rating_count) },
    { key: 'pending', label: 'بانتظار التصحيح', align: 'end', cell: o => <span className="num">{formatNumber(o.pending)}</span> },
  ];
  const filtered = Boolean(search.trainer || search.idle);
  return <>
    <PageHeader title="تقرير المدربين" total={result.total} description="لكل مدرب دفعاته في الفترة، وما قُدّم من جلسات وما لم يُقدَّم، وحضور متدربيه وتقييمهم وما ينتظر تصحيحه."
      action={<ButtonLink variant="secondary" href={trainersHref(search, '/admin/reports/trainers/export')}>تصدير CSV</ButtonLink>} />
    <FilterBar action="/admin/reports/trainers" submitLabel="تصفية" clearHref="/admin/reports/trainers"
      primary={[{ kind: 'date', name: 'from', label: 'من', value: search.from }, { kind: 'date', name: 'to', label: 'إلى', value: search.to },
        { kind: 'select', name: 'trainer', label: 'المدرب', value: search.trainer, options: [{ value: '', label: 'كل المدربين' }, ...result.options.map(t => ({ value: t.id, label: t.name }))] }]}
      extra={[{ kind: 'select', name: 'idle', label: 'المدربون بلا دفعات', value: search.idle ? '1' : '', options: [{ value: '', label: 'إخفاؤهم' }, { value: '1', label: 'إظهار المدربين النشطين بلا دفعات' }] }]} />
    <p className="hint" role="note">الفترة من {search.from} إلى {search.to} بتوقيت مكة. تدخل الدفعات المنشورة التي تتقاطع معها ولمدربها إسناد قائم. الجلسة التي لم يُسجَّل بدؤها تُحسب على كل مدرب مسند للدفعة، والتي قُدّمت تُحسب على من سجّل بدايتها.
      الحضور يشمل جلسات الدفعة من بدايتها حتى نهاية الفترة أو اليوم إن كان أبكر. التصحيح المعروض هو ما ينتظر الآن.</p>
    {result.truncated && <p className="hint" role="note">يضم التقرير {formatNumber(result.total)} مدربًا، والمعروض أول ٢٠٠. اختر مدربًا أو ضيّق الفترة.</p>}
    <DataTable caption="ملخص المدربين" columns={summary} rows={result.trainers} rowKey={t => t.user_id}
      empty={<EmptyState text={filtered ? 'لا يوجد مدربون يطابقون التصفية في هذه الفترة.' : 'لا توجد دفعات لمدربين في هذه الفترة.'} action={filtered ? <ButtonLink variant="secondary" href="/admin/reports/trainers">مسح التصفية</ButtonLink> : undefined} />}
      footer={<ListFooter shown={result.trainers.length} total={result.total} />} />
    {flat.length > 0 && <section aria-labelledby="offerings-heading" className="reports-detail"><h2 id="offerings-heading">دفعات كل مدرب</h2>
      <DataTable caption="دفعات المدربين في الفترة" columns={detail} rows={flat} rowKey={o => `${o.trainer_id}:${o.offering_id}`} footer={<ListFooter shown={flat.length} />} /></section>}
  </>;
}
