import { requireStaff } from '@/lib/access/server';
import { learnerViewLinks } from '@/lib/access/navigation';
import { productModulesEnabled } from '@/lib/product/config';
import { SectionTabs } from '@/components/ui/section-tabs';
import { makkahDate } from '@/components/training/display';
import { ENROLLMENT_STATUS_OPTIONS, LEARNER_EXPORT_CAP, LEARNER_PAGE_SIZE, learnerHref, parseLearnerSearch, staffRolesLabel } from '@/lib/learners/input';
import { formatNumber } from '@/lib/format/plural';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { DataTable, ListFooter, Ltr, NameCell, RowLink, type Column } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { RowActions } from '@/components/ui/row-actions';
export const metadata = { title: 'المتدربون' };
export const dynamic = 'force-dynamic';
type Row = { staff_roles: string[]; user_id: string; sort_name: string; full_name: string | null; email: string | null; phone: string | null; status: string; last_sign_in_at: string | null; enrollments: number; certificates: number; last_activity: string | null };
type Result = { learners: Row[]; total: number; has_more: boolean; next: { name: string; id: string } | null; options: { courses: Array<{ id: string; title: string }>; offerings: Array<{ id: string; course_id: string; title: string; starts_at: string }> } };

export default async function LearnersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db, context } = await requireStaff('registrations.manage');
  const search = parseLearnerSearch(await searchParams);
  const { data, error } = await db.rpc('learners_list', { search_text: search.q, course_filter: search.course || null, offering_filter: search.offering || null,
    status_filter: search.status, cursor_name: search.cursor?.name ?? null, cursor_id: search.cursor?.id ?? null, page_size: LEARNER_PAGE_SIZE });
  const result = data as Result | null;
  if (error || !result || !Array.isArray(result.learners)) throw new Error('Learners could not be loaded');
  const filtered = Boolean(search.q || search.course || search.offering || search.status);
  const offerings = search.course ? result.options.offerings.filter(o => o.course_id === search.course) : result.options.offerings;
  const reset = { ...search, cursor: null };
  // The list is paged by a cursor on the name only, so no column here can be sorted over all results: no sortable headers.
  const columns: Column<Row>[] = [
    { key: 'name', label: 'المتدرب', cell: l => <NameCell
      primary={<RowLink href={`/admin/learners/${l.user_id}`}>{l.full_name || (l.email ? <Ltr value={l.email} /> : 'حساب دون اسم')}</RowLink>}
      secondary={<>{l.full_name ? (l.email ? <Ltr value={l.email} /> : 'لا بريد') : null}{l.phone && <Ltr value={l.phone} />}</>} /> },
    { key: 'state', label: 'الحساب', cell: l => <span className="ui-badges">
      <Badge tone={l.status === 'active' ? 'success' : 'neutral'}>{l.status === 'active' ? 'نشط' : l.status === 'archived' ? 'مؤرشف' : 'معطّل'}</Badge>
      {!l.full_name && <Badge tone="warning">الملف غير مكتمل</Badge>}
      {l.staff_roles.length > 0 && <Badge>فريق العمل، {staffRolesLabel(l.staff_roles)}</Badge>}</span> },
    { key: 'enrollments', label: 'التسجيلات', align: 'end', cell: l => <span className="num">{formatNumber(l.enrollments)}</span> },
    { key: 'certificates', label: 'الشهادات', align: 'end', cell: l => <span className="num">{formatNumber(l.certificates)}</span> },
    { key: 'activity', label: 'آخر نشاط', cell: l => l.last_activity ? <span className="num">{makkahDate(l.last_activity)}</span> : <span className="hint">لا نشاط بعد</span> },
    { key: 'actions', label: 'الإجراءات', hideLabel: true, align: 'end', cell: l => <RowActions><ButtonLink variant="ghost" size="sm" href={`/admin/learners/${l.user_id}`}>فتح</ButtonLink></RowActions> },
  ];
  return <>
    <PageHeader title="المتدربون" total={result.total} description="كل حسابات المتدربين، ومعهم أي عضو في الفريق مسجَّل في دورة. افتح المتدرب لترى كل ما يخصه."
      action={<ButtonLink variant="secondary" href={learnerHref(reset, '/admin/learners/export')}>تصدير CSV</ButtonLink>} />
    <SectionTabs label="المتدربون" tabs={learnerViewLinks(context, productModulesEnabled())} current="/admin/learners" />
    {result.total > LEARNER_EXPORT_CAP && <p className="hint" role="note">القائمة تضم {formatNumber(result.total)} حسابًا، والتصدير يتوقف عند {formatNumber(LEARNER_EXPORT_CAP)} صف؛ ضيّق التصفية ليشمل التصدير كل ما تحتاجه.</p>}
    <FilterBar action="/admin/learners"
      search={{ name: 'q', label: 'الاسم أو البريد أو الجوال', value: search.q, placeholder: 'ابحث عن متدرب' }}
      primary={[
        { kind: 'select', name: 'course', label: 'الدورة', value: search.course, options: [{ value: '', label: 'كل الدورات' }, ...result.options.courses.map(c => ({ value: c.id, label: c.title }))] },
        { kind: 'select', name: 'offering', label: 'الدفعة', value: search.offering, options: [{ value: '', label: 'كل الدفعات' }, ...offerings.map(o => ({ value: o.id, label: `${o.title} — ${makkahDate(o.starts_at)}` }))] },
      ]}
      extra={[{ kind: 'select', name: 'status', label: 'حالة التسجيل', value: search.status, options: ENROLLMENT_STATUS_OPTIONS.map(([value, label]) => ({ value, label })) }]} />
    <DataTable caption="قائمة المتدربين" columns={columns} rows={result.learners} rowKey={l => l.user_id}
      empty={<EmptyState text={filtered ? 'لا يوجد متدربون يطابقون التصفية.' : 'لا يوجد متدربون بعد.'} action={filtered ? <ButtonLink variant="secondary" href="/admin/learners">مسح التصفية</ButtonLink> : undefined} />}
      footer={<ListFooter shown={result.learners.length} total={result.total}
        previousHref={search.cursor ? learnerHref(reset) : null} nextHref={result.has_more && result.next ? learnerHref({ ...search, cursor: result.next }) : null} />} />
  </>;
}
