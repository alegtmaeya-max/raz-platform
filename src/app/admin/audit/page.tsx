import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS, hasPermission, isStaffRole } from '@/lib/access/types';
import { trainingAuditDetails, type AuditNames } from '@/lib/access/audit-presentation';
import type { TrainingWorkspace } from '@/lib/training/types';
import { actionNames } from '@/lib/access/action-labels';
import { formatNumber } from '@/lib/format/plural';
import { ButtonLink } from '@/components/ui/button';
import { DataTable, ListFooter, NameCell, type Column } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { SectionTabs } from '@/components/ui/section-tabs';
import { reportLinks } from '@/lib/access/navigation';
import { productModulesEnabled } from '@/lib/product/config';
import { formatDateTime } from '@/lib/format/locale';
import { AUDIT_GROUP_LABELS, AUDIT_GROUP_ORDER, cleanDay, filterAudit, isAuditGroup } from '@/lib/access/audit-filter';
export const metadata = { title: 'سجل الإجراءات' };
type AuditEvent = { id: string; actor_id: string | null; action: string; target_user_id: string | null; reason: string | null; created_at: string; details: Record<string, unknown> };
function displayAction(event: AuditEvent) {
  if (event.action === 'training.trainer.assign' && event.details.enabled === false) return 'إزالة تعيين مدرب';
  return actionNames[event.action] ?? event.action;
}
function displayReason(event: AuditEvent) {
  if (event.action === 'audit.read' && event.reason === 'Administrator viewed audit log') return 'راجع مدير النظام سجل الإجراءات';
  if (event.action === 'sessions.revoke_current' && event.reason === 'User sign out') return 'سجّل صاحب الحساب الخروج';
  return event.reason ?? '';
}
export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db, context } = await requireStaff('audit.view');
  const params = await searchParams;
  const one = (key: string) => { const value = params[key]; return (Array.isArray(value) ? value[0] : value) ?? ''; };
  const q = one('q').trim().slice(0, 100);
  const group = isAuditGroup(one('group')) ? one('group') as keyof typeof AUDIT_GROUP_LABELS : '';
  const from = cleanDay(one('from'));
  const to = cleanDay(one('to'));
  const filtered = Boolean(q || group || from || to);
  const { data, error } = await db.rpc('admin_list_audit');
  if (error?.code === 'PT429') return <><PageHeader eyebrow="متابعة العمليات" title="سجل الإجراءات" />
    <SectionTabs label="التقارير" tabs={reportLinks(context, productModulesEnabled())} current="/admin/audit" />
    <section className="notice" role="status"><p>تكررت طلبات عرض السجل خلال وقت قصير. انتظر دقيقة ثم أعد المحاولة. تبقى بقية مهام الإدارة متاحة.</p>
      <Link href="/admin/audit" prefetch={false}>إعادة تحميل السجل</Link></section></>;
  if (error) throw new Error('Audit could not be loaded');
  const all = (data ?? []) as AuditEvent[];
  // Names for the ids on screen. Best effort: when the lookup is unavailable the page shows the ids as before.
  const ids = [...new Set(all.flatMap(event => [event.actor_id, event.target_user_id]).filter((id): id is string => Boolean(id)))].slice(0, 200);
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: people } = await db.rpc('audit_people', { ids });
    if (Array.isArray(people)) for (const person of people as Array<{ id: string; full_name: string | null }>) if (person.full_name) names.set(person.id, person.full_name);
  }
  // An ID is never shown to the reader: an account without a name (removed, or not readable) says so in words.
  const person = (id: string | null, empty: string) => id ? (names.get(id) ?? 'حساب غير متاح') : empty;
  // Titles for the courses, offerings, trainers and categories the events point at (people who manage training only).
  const records: AuditNames = {};
  if (hasPermission(context, 'training.manage') && all.some(event => event.action.startsWith('training.'))) {
    const { data: workspace } = await db.rpc('training_workspace');
    const space = workspace as Partial<TrainingWorkspace> | null;
    if (space && Array.isArray(space.courses) && Array.isArray(space.offerings)) {
      const courseTitles = new Map(space.courses.map(course => [course.id, course.title] as const));
      const day = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' });
      records.course = courseTitles;
      records.offering = new Map(space.offerings.map(offering => [offering.id, `${courseTitles.get(offering.course_id) ?? 'دورة'}، تبدأ ${day.format(new Date(offering.starts_at))}`] as const));
      records.trainer = new Map((space.trainers ?? []).map(trainer => [trainer.id, trainer.display_name] as const));
      records.category = new Map((space.categories ?? []).map(category => [category.id, category.name] as const));
    }
  }
  // The database returns the latest 100 in one go, so searching inside them is exact for those rows; older events are not searchable here.
  const events = filterAudit(all, { text: q, group, from, to, label: event => `${displayAction(event)} ${displayReason(event)}` });
  const time = { format: formatDateTime };
  const columns: Column<AuditEvent>[] = [
    { key: 'action', label: 'الإجراء', cell: event => <div className="ui-name"><strong>{displayAction(event)}</strong>
      {typeof event.details.role === 'string' && <span>{isStaffRole(event.details.role) ? ROLE_LABELS[event.details.role] : typeof event.details.label === 'string' ? event.details.label : 'دور مخصص'}</span>}
      {typeof event.details.count === 'number' && <span>الجلسات المسحوبة: {formatNumber(event.details.count)}</span>}
      {trainingAuditDetails(event.action, event.details, hasPermission(context, 'training.manage'), records).map((detail) => <dl className="audit-change-details" key={detail.label}><dt>{detail.label}</dt><dd>{detail.href ? <Link prefetch={false} href={detail.href} aria-label={`فتح ${detail.label}: ${detail.value}`}><bdi>{detail.value}</bdi></Link> : <bdi>{detail.value}</bdi>}</dd></dl>)}</div> },
    { key: 'who', label: 'من نفّذ الإجراء', cell: event => <NameCell primary={<><span className="ui-audit-role">نفّذه</span> {person(event.actor_id, 'تهيئة موثقة')}</>} secondary={event.target_user_id ? <><span className="ui-audit-role">على حساب</span> {person(event.target_user_id, '')}</> : undefined} /> },
    { key: 'reason', label: 'السبب', cell: event => displayReason(event) || <span className="hint">—</span> },
    { key: 'time', label: 'التوقيت — مكة', cell: event => <time className="num" dateTime={event.created_at}>{time.format(new Date(event.created_at))}</time> },
  ];
  return <>
    <PageHeader eyebrow="متابعة العمليات" title="سجل الإجراءات" total={all.length} description="آخر الإجراءات المسجلة على الحسابات والصلاحيات والتدريب. لا يمكن تعديل السجل من هذه المساحة."
      action={<ButtonLink variant="secondary" href="/admin/audit">تحديث</ButtonLink>} />
    <SectionTabs label="التقارير" tabs={reportLinks(context, productModulesEnabled())} current="/admin/audit" />
    <FilterBar action="/admin/audit" submitLabel="تصفية" search={{ name: 'q', label: 'الإجراء أو السبب', value: q, placeholder: 'ابحث ضمن أحدث 100 إجراء' }}
      primary={[{ kind: 'select', name: 'group', label: 'نوع الإجراء', value: group, options: [{ value: '', label: 'كل الأنواع' }, ...AUDIT_GROUP_ORDER.map(value => ({ value, label: AUDIT_GROUP_LABELS[value] }))] }]}
      extra={[{ kind: 'date', name: 'from', label: 'من تاريخ', value: from }, { kind: 'date', name: 'to', label: 'إلى تاريخ', value: to }]} />
    <DataTable caption="أحدث 100 إجراء" columns={columns} rows={events} rowKey={event => event.id}
      empty={all.length && filtered ? <EmptyState text="لا توجد إجراءات تطابق البحث أو التصفية ضمن أحدث 100 إجراء." action={<ButtonLink variant="secondary" href="/admin/audit">مسح التصفية</ButtonLink>} /> : <EmptyState text="لا توجد إجراءات مسجلة بعد." />}
      footer={<ListFooter shown={events.length} total={all.length} />} />
  </>;
}
