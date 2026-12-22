import { requireStaff } from '@/lib/access/server';
import { makkahDate } from '@/components/training/display';
import { count, formatNumber } from '@/lib/format/plural';
import { formatDay, formatNumber as formatDecimal } from '@/lib/format/locale';
import { parseTrainersSearch, trainersHref } from '@/lib/reports/input';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { DataTable, EmptyCell, ListFooter, NameCell, RowLink, type Column } from '@/components/ui/data-table';
import { ReportNote } from '@/components/ui/report-note';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { SectionTabs } from '@/components/ui/section-tabs';
import { reportLinks } from '@/lib/access/navigation';
import { productModulesEnabled } from '@/lib/product/config';
export const metadata = { title: 'تقرير المدربين' };
export const dynamic = 'force-dynamic';

type OfferingRow = { offering_id: string; course_title: string; starts_at: string; ends_at: string; sessions_delivered: number; sessions_undelivered: number; sessions_not_ended: number;
  attendance_percent: number | null; rating_average: number | null; rating_count: number; pending: number; oldest_pending: string | null };
type Trainer = { user_id: string; display_name: string; active: boolean; offerings: number; running: number; delivered: number; undelivered: number; not_ended: number;
  attendance_percent: number | null; rating_average: number | null; rating_count: number; pending: number; oldest_pending: string | null; offering_rows: OfferingRow[] };
type Result = { trainers: Trainer[]; total: number; truncated: boolean; options: Array<{ id: string; name: string }> };
type Flat = OfferingRow & { trainer_id: string; trainer_name: string };

const ATTENDANCE_TITLE = 'حضور متدربي دفعاته من بداية الدفعة حتى نهاية الفترة (أو اليوم إن كان أبكر)';
const RATING_TITLE = 'متوسط تقييمات استبيانات دفعاته من 5، وتحته عدد التقييمات';
const pct = (value: number | null) => value == null ? <EmptyCell reason="لا حضور مسجّل لمتدربي دفعاته" /> : <span className="num">{formatNumber(value)}%</span>;
// «4.5 / 5» with «(3 تقييمات)» under it; a bare «—» when no one has rated yet.
const rating = (average: number | null, ratings: number) => average == null || !ratings ? <EmptyCell reason="لا تقييمات بعد" />
  : <span className="num">{formatDecimal(average, 1)} / 5<small className="ui-sub">({count(ratings, 'rating')})</small></span>;
const delivered = (n: number) => <span className="num">{formatNumber(n)}</span>;
// Colour only adds to the column's own name; zero stays plain.
const undelivered = (n: number) => <span className={n > 0 ? 'num num-warning' : 'num'}>{formatNumber(n)}</span>;
type SessionCounts = { delivered: number; undelivered: number; not_ended: number };
// «قُدّمت» and «لم تُقدَّم» always; «لم يُسجَّل إنهاؤها» only when some row has one.
function sessionColumns<T>(rows: T[], of: (row: T) => SessionCounts): Column<T>[] {
  const cols: Column<T>[] = [
    { key: 'delivered', label: 'قُدّمت', align: 'end', title: 'جلسات انتهى موعدها في الفترة وسُجّل بدؤها، على من سجّل البداية', cell: r => delivered(of(r).delivered) },
    { key: 'undelivered', label: 'لم تُقدَّم', align: 'end', title: 'جلسات انتهى موعدها في الفترة ولم يُسجَّل بدؤها، على كل مدرب مسند للدفعة', cell: r => undelivered(of(r).undelivered) },
  ];
  if (rows.some(r => of(r).not_ended > 0)) cols.push({ key: 'not_ended', label: 'لم يُسجَّل إنهاؤها', align: 'end', title: 'جلسات سُجّل بدؤها ولم يُسجَّل إنهاؤها', cell: r => undelivered(of(r).not_ended) });
  return cols;
}

export default async function TrainersReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db, context } = await requireStaff('training.manage');
  const search = parseTrainersSearch(await searchParams);
  const { data, error } = await db.rpc('trainers_report', { from_date: search.from, to_date: search.to, trainer_filter: search.trainer || null, include_idle: search.idle });
  const result = data as Result | null;
  if (error || !result || !Array.isArray(result.trainers)) throw new Error('Trainers report could not be loaded');
  const flat: Flat[] = result.trainers.flatMap(t => t.offering_rows.map(o => ({ ...o, trainer_id: t.user_id, trainer_name: t.display_name })));

  const summary: Column<Trainer>[] = [
    { key: 'name', label: 'المدرب', cell: t => <NameCell primary={t.display_name} secondary={!t.active ? <Badge tone="neutral">غير نشط</Badge> : undefined} /> },
    { key: 'offerings', label: 'الدفعات في الفترة', align: 'end', cell: t => <span className="num">{formatNumber(t.offerings)}<small className="ui-sub">{formatNumber(t.running)} منها جارية</small></span> },
    ...sessionColumns(result.trainers, t => t),
    { key: 'attendance', label: 'حضور متدربي دفعاته حتى نهاية الفترة', align: 'end', title: ATTENDANCE_TITLE, cell: t => pct(t.attendance_percent) },
    { key: 'rating', label: 'متوسط التقييم', align: 'end', title: RATING_TITLE, cell: t => rating(t.rating_average, t.rating_count) },
    { key: 'pending', label: 'بانتظار التصحيح الآن', align: 'end', cell: t => t.pending ? <span className="num">{formatNumber(t.pending)}{t.oldest_pending && <small className="ui-sub">الأقدم {makkahDate(t.oldest_pending)}</small>}</span> : <span className="num">{formatNumber(0)}</span> },
  ];
  const detail: Column<Flat>[] = [
    { key: 'trainer', label: 'المدرب', cell: o => o.trainer_name },
    { key: 'course', label: 'الدفعة', cell: o => <NameCell primary={<RowLink href={`/admin/training/offerings/${o.offering_id}?tab=learners`}>{o.course_title}</RowLink>} secondary={<span className="num">{makkahDate(o.starts_at)}</span>} /> },
    ...sessionColumns(flat, o => ({ delivered: o.sessions_delivered, undelivered: o.sessions_undelivered, not_ended: o.sessions_not_ended })),
    { key: 'attendance', label: 'الحضور', align: 'end', title: ATTENDANCE_TITLE, cell: o => pct(o.attendance_percent) },
    { key: 'rating', label: 'التقييم', align: 'end', title: RATING_TITLE, cell: o => rating(o.rating_average, o.rating_count) },
    { key: 'pending', label: 'بانتظار التصحيح', align: 'end', cell: o => <span className="num">{formatNumber(o.pending)}</span> },
  ];
  const filtered = Boolean(search.trainer || search.idle);
  return <>
    <PageHeader title="تقرير المدربين" total={result.total} description="لكل مدرب دفعاته في الفترة، وما قُدّم من جلسات وما لم يُقدَّم، وحضور متدربيه وتقييمهم وما ينتظر تصحيحه."
      action={<ButtonLink variant="secondary" href={trainersHref(search, '/admin/reports/trainers/export')}>تصدير CSV</ButtonLink>} />
    <SectionTabs label="التقارير" tabs={reportLinks(context, productModulesEnabled())} current="/admin/reports/trainers" />
    <FilterBar action="/admin/reports/trainers" submitLabel="تصفية" clearHref="/admin/reports/trainers"
      primary={[{ kind: 'date', name: 'from', label: 'من', value: search.from }, { kind: 'date', name: 'to', label: 'إلى', value: search.to },
        { kind: 'select', name: 'trainer', label: 'المدرب', value: search.trainer, options: [{ value: '', label: 'كل المدربين' }, ...result.options.map(t => ({ value: t.id, label: t.name }))] }]}
      extra={[{ kind: 'select', name: 'idle', label: 'المدربون بلا دفعات', value: search.idle ? '1' : '', options: [{ value: '', label: 'إخفاؤهم' }, { value: '1', label: 'إظهار المدربين النشطين بلا دفعات' }] }]} />
    <ReportNote summary={<>الفترة من <span className="num">{formatDay(search.from)}</span> إلى <span className="num">{formatDay(search.to)}</span> بتوقيت مكة.</>}>
      <ul>
        <li>تدخل الدفعات المنشورة التي تتقاطع مع الفترة ولمدربها إسناد قائم.</li>
        <li>«قُدّمت»: جلسة انتهى موعدها في الفترة وسُجّل بدؤها، وتُحسب على من سجّل بدايتها.</li>
        <li>«لم تُقدَّم»: جلسة انتهى موعدها في الفترة بلا تسجيل بدء، وتُحسب على كل مدرب مسند للدفعة.</li>
        <li>«لم يُسجَّل إنهاؤها»: جلسة سُجّل بدؤها ولم يُسجَّل إنهاؤها، ويظهر العمود عند وجودها فقط.</li>
        <li>الحضور يشمل جلسات الدفعة من بدايتها حتى نهاية الفترة، أو اليوم إن كان أبكر.</li>
        <li>التقييم متوسط استبيانات دفعاته من 5، وتحته عدد التقييمات. «—» يعني لا تقييمات بعد.</li>
        <li>التصحيح المعروض هو ما ينتظر الآن.</li>
      </ul>
    </ReportNote>
    {result.truncated && <p className="hint" role="note">يضم التقرير {formatNumber(result.total)} مدربًا، والمعروض أول 200. اختر مدربًا أو ضيّق الفترة.</p>}
    <DataTable caption="ملخص المدربين" columns={summary} rows={result.trainers} rowKey={t => t.user_id}
      empty={<EmptyState text={filtered ? 'لا يوجد مدربون يطابقون التصفية في هذه الفترة.' : 'لا توجد دفعات لمدربين في هذه الفترة.'} action={filtered ? <ButtonLink variant="secondary" href="/admin/reports/trainers">مسح التصفية</ButtonLink> : undefined} />}
      footer={<ListFooter shown={result.trainers.length} total={result.total} />} />
    {flat.length > 0 && <section aria-labelledby="offerings-heading" className="reports-detail"><h2 id="offerings-heading">دفعات كل مدرب</h2>
      <DataTable caption="دفعات المدربين في الفترة" columns={detail} rows={flat} rowKey={o => `${o.trainer_id}:${o.offering_id}`} footer={<ListFooter shown={flat.length} />} /></section>}
  </>;
}
