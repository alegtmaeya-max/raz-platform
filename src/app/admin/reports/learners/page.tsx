import { requireStaff } from '@/lib/access/server';
import { ENROLLMENT_STATUS_OPTIONS, LEARNER_PAGE_SIZE, learnerHref, parseLearnerSearch, staffRolesLabel } from '@/lib/learners/input';
import { makkahDate } from '@/components/training/display';
import { formatNumber } from '@/lib/format/plural';
import { accountStatusLabel, type LearnerReportRow } from '@/lib/reports/input';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { DataTable, ListFooter, Ltr, NameCell, RowLink, type Column } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
export const metadata = { title: 'تقرير المتدربين' };
export const dynamic = 'force-dynamic';

type Row = LearnerReportRow & { user_id: string; sort_name: string };
type Result = { learners: Row[]; total: number; has_more: boolean; next: { name: string; id: string } | null; options: { courses: Array<{ id: string; title: string }>; offerings: Array<{ id: string; course_id: string; title: string; starts_at: string }> } };
const BASE = '/admin/reports/learners';

export default async function LearnersReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db } = await requireStaff('registrations.manage');
  const search = parseLearnerSearch(await searchParams);
  const { data, error } = await db.rpc('learners_report', { search_text: search.q, course_filter: search.course || null, offering_filter: search.offering || null,
    status_filter: search.status, cursor_name: search.cursor?.name ?? null, cursor_id: search.cursor?.id ?? null, page_size: LEARNER_PAGE_SIZE });
  const result = data as Result | null;
  if (error || !result || !Array.isArray(result.learners)) throw new Error('Learners report could not be loaded');
  const filtered = Boolean(search.q || search.course || search.offering || search.status);
  const offerings = search.course ? result.options.offerings.filter(o => o.course_id === search.course) : result.options.offerings;
  const reset = { ...search, cursor: null };
  const columns: Column<Row>[] = [
    { key: 'name', label: 'المتدرب', cell: l => <NameCell
      primary={<RowLink href={`/admin/learners/${l.user_id}`}>{l.full_name || (l.email ? <Ltr value={l.email} /> : 'حساب دون اسم')}</RowLink>}
      secondary={<>{l.full_name ? (l.email ? <Ltr value={l.email} /> : 'لا بريد') : null}{l.status !== 'active' && <Badge tone="neutral">{accountStatusLabel(l.status)}</Badge>}
        {(l.staff_roles ?? []).length > 0 && <Badge>فريق العمل، {staffRolesLabel(l.staff_roles)}</Badge>}</>} /> },
    { key: 'enrollments', label: 'التسجيلات', align: 'end', cell: l => <span className="num">{formatNumber(l.enrollments)}</span> },
    { key: 'attendance', label: 'الحضور الكلي', align: 'end', cell: l => l.attendance_percent == null ? <span className="hint">لا بيانات</span> : <span className="num">{formatNumber(l.attendance_percent)}٪</span> },
    { key: 'tasks', label: 'الواجبات والاختبارات المنجزة', align: 'end', cell: l => l.tasks_expected ? <span className="num">{formatNumber(l.tasks_done)} من {formatNumber(l.tasks_expected)}</span> : <span className="hint">لا مطلوب</span> },
    { key: 'certificates', label: 'الشهادات', align: 'end', cell: l => <span className="num">{formatNumber(l.certificates)}</span> },
    { key: 'eligibility', label: 'الأهلية للشهادة', cell: l => l.enrollments === 0 ? <span className="hint">لا تسجيلات</span> : <span className="ui-stack">
      {l.ended > 0 ? <span className="num">{l.eligible === l.ended ? <Badge tone="success">مؤهل في {formatNumber(l.eligible)} من {formatNumber(l.ended)}</Badge> : <Badge tone={l.eligible ? 'info' : 'warning'}>مؤهل في {formatNumber(l.eligible)} من {formatNumber(l.ended)}</Badge>}<small className="ui-sub">دفعات منتهية</small></span> : null}
      {l.in_progress > 0 && <span className="num">قيد الدراسة في {formatNumber(l.in_progress)}</span>}</span> },
  ];
  return <>
    <PageHeader title="تقرير المتدربين" total={result.total} description="كل متدرب مع حضوره الكلي وما أنجزه وشهاداته وأهليته. القائمة وقواعد المطابقة نفسها في «المتدربون»."
      action={<ButtonLink variant="secondary" href={learnerHref(reset, `${BASE}/export`)}>تصدير CSV</ButtonLink>} />
    <FilterBar action={BASE} clearHref={BASE}
      search={{ name: 'q', label: 'الاسم أو البريد أو الجوال', value: search.q, placeholder: 'ابحث عن متدرب' }}
      primary={[
        { kind: 'select', name: 'course', label: 'الدورة', value: search.course, options: [{ value: '', label: 'كل الدورات' }, ...result.options.courses.map(c => ({ value: c.id, label: c.title }))] },
        { kind: 'select', name: 'offering', label: 'الدفعة', value: search.offering, options: [{ value: '', label: 'كل الدفعات' }, ...offerings.map(o => ({ value: o.id, label: `${o.title} — ${makkahDate(o.starts_at)}` }))] },
      ]}
      extra={[{ kind: 'select', name: 'status', label: 'حالة التسجيل أو الحساب', value: search.status, options: ENROLLMENT_STATUS_OPTIONS.map(([value, label]) => ({ value, label })) }]} />
    <p className="hint" role="note">الأرقام على التسجيلات غير الملغاة{search.course || search.offering ? '، ومقصورة على الدورة أو الدفعة المختارة' : ''}. «منجز» يعني واجبًا سُلِّم (بانتظار التصحيح أو مقبول) واختبارًا أُنهي (نجح أو لم ينجح)؛ النجاح في عمود الأهلية.
      الأهلية لا تُحكم إلا بعد انتهاء الدفعة، وما قبل ذلك «قيد الدراسة».</p>
    <DataTable caption="تقرير المتدربين" columns={columns} rows={result.learners} rowKey={l => l.user_id}
      empty={<EmptyState text={filtered ? 'لا يوجد متدربون يطابقون التصفية.' : 'لا يوجد متدربون بعد.'} action={filtered ? <ButtonLink variant="secondary" href={BASE}>مسح التصفية</ButtonLink> : undefined} />}
      footer={<ListFooter shown={result.learners.length} total={result.total}
        previousHref={search.cursor ? learnerHref(reset, BASE) : null} nextHref={result.has_more && result.next ? learnerHref({ ...search, cursor: result.next }, BASE) : null} />} />
  </>;
}
