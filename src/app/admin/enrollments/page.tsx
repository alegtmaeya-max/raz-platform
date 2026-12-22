import Link from 'next/link';
import { count } from '@/lib/format/plural';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { productModulesEnabled } from '@/lib/product/config';
import { makkahDate } from '@/components/training/display';
import { DASHBOARD_EXPORT_CAP, DASHBOARD_MAX, DASHBOARD_PAGE, STATUS_OPTIONS, dashboardArgs, dashboardHref, parseDashboardSearch, quickLabel, type DashboardRow } from '@/lib/enrollments/input';
import { OfferingsTable } from '@/components/enrollments/offerings-table';
import { BulkBar } from '@/components/enrollments/bulk-bar';
import { hasPermission } from '@/lib/access/types';
import { ButtonLink } from '@/components/ui/button';
import { ListFooter } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { SectionTabs } from '@/components/ui/section-tabs';
export const metadata = { title: 'التسجيل والدفعات' };
export const dynamic = 'force-dynamic';

type Alerts = {
  low_fill: Array<{ offering_id: string; course_title: string; closes_at: string; occupied: number; capacity: number; occupancy_percent: number | null }>;
  incomplete: Array<{ offering_id: string; course_title: string; starts_at: string; no_trainer: boolean; no_sessions: boolean }>;
  starting_open: Array<{ offering_id: string; course_title: string; starts_at: string; closes_at: string; occupied: number; capacity: number }>;
  undelivered: Array<{ id: string; title: string; ends_at: string; offering_id: string; course_title: string; problem: 'not_started' | 'not_ended' }>;
};
type Cards = { open_now: number; closing_72h: number; full: number; starting_7d: number; seats_capacity: number; seats_occupied: number; seats_percent: number | null;
  weekly: { this_week: number; previous_week: number } };
type Result = { now: string; cards: Cards; alerts: Alerts; rows: DashboardRow[]; total: number; has_more: boolean;
  options: { courses: Array<{ id: string; title: string }>; trainers: Array<{ id: string; name: string }> } };

const n = (value: number) => value.toLocaleString('ar-SA-u-nu-latn');
const pct = (value: number | null) => (value === null ? '—' : `${value.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: 1 })}%`);

export default async function EnrollmentsDashboard({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!productModulesEnabled()) notFound();
  const { db, context } = await requireStaff('registrations.manage');
  const canAssign = hasPermission(context, 'trainers.assign');
  const canClose = hasPermission(context, 'training.manage');
  const raw = await searchParams;
  const search = parseDashboardSearch(raw);
  const { data, error } = await db.rpc('enrollment_dashboard', { ...dashboardArgs(search), row_limit: search.n });
  const result = data as Result | null;
  if (error || !result || !Array.isArray(result.rows) || !result.cards) throw new Error('Enrollment dashboard could not be loaded');
  const { cards, alerts } = result;
  const filtered = Boolean(search.q || search.status || search.course || search.trainer || search.from || search.to || search.quick);
  const base = { ...search, n: DASHBOARD_PAGE };
  const delta = cards.weekly.this_week - cards.weekly.previous_week;
  const cardLink = (quick: string, label: string, value: number) => <Link key={quick} className="enrollment-card" href={dashboardHref({ quick })} aria-current={search.quick === quick ? 'true' : undefined}>
    <span>{label}</span><strong>{n(value)}</strong></Link>;
  const hasAlerts = alerts.low_fill.length + alerts.incomplete.length + alerts.starting_open.length + alerts.undelivered.length > 0;
  const showAll = (Array.isArray(raw.cols) ? raw.cols[0] : raw.cols) === 'all';
  const columnsHref = `${dashboardHref({ ...search, n: search.n > DASHBOARD_PAGE ? search.n : undefined })}${showAll ? '' : `${dashboardHref(search).includes('?') ? '&' : '?'}cols=all`}`;
  return <><PageHeader title="التسجيل والدفعات" total={result.total} description="كل الدفعات في مكان واحد: المقاعد والإشغال وموعد إغلاق التسجيل. اضغط أي بطاقة لتصفية الجدول عليها."
      action={<ButtonLink variant="secondary" href={dashboardHref({ ...search, n: undefined }, '/admin/enrollments/export')}>تصدير CSV</ButtonLink>} />
    <section aria-label="ملخص التسجيل" className="enrollment-cards">
      {cardLink('open', 'مفتوحة للتسجيل الآن', cards.open_now)}
      {cardLink('closing72', 'تُغلق خلال 72 ساعة', cards.closing_72h)}
      {cardLink('full', 'مكتملة المقاعد', cards.full)}
      {cardLink('starting7', 'تبدأ خلال 7 أيام', cards.starting_7d)}
      <div className="enrollment-card"><span>إجمالي المقاعد (القادمة والجارية)</span><strong>{pct(cards.seats_percent)}</strong>
        <span>{n(cards.seats_occupied)} مشغول من {n(cards.seats_capacity)}</span></div>
      <div className="enrollment-card"><span>تسجيلات هذا الأسبوع</span><strong>{n(cards.weekly.this_week)}</strong>
        <span>{delta === 0 ? 'مثل الأسبوع السابق' : delta > 0 ? `أكثر بـ ${n(delta)} من الأسبوع السابق` : `أقل بـ ${n(-delta)} من الأسبوع السابق`} ({n(cards.weekly.previous_week)})</span></div>
    </section>
    {hasAlerts && <section aria-label="تنبيهات" className="enrollment-alerts">
      {alerts.low_fill.length > 0 && <div className="enrollment-alert" role="note"><h2>تُغلق خلال 48 ساعة وإشغالها أقل من 50%</h2><ul>{alerts.low_fill.map(a =>
        <li key={a.offering_id}><Link href={`/admin/enrollments/${a.offering_id}`}>{a.course_title}</Link> — يُغلق {makkahDate(a.closes_at)}، {n(a.occupied)} من {n(a.capacity)} ({pct(a.occupancy_percent)})</li>)}</ul></div>}
      {alerts.incomplete.length > 0 && <div className="enrollment-alert" role="note"><h2>دفعات منشورة تنقصها بيانات</h2><ul>{alerts.incomplete.map(a =>
        <li key={a.offering_id}><Link href={`/admin/training/offerings/${a.offering_id}`}>{a.course_title}</Link> — تبدأ {makkahDate(a.starts_at)}: {[a.no_trainer && 'بلا مدرب', a.no_sessions && 'بلا جلسات'].filter(Boolean).join(' و')}</li>)}</ul></div>}
      {alerts.starting_open.length > 0 && <div className="enrollment-alert" role="note"><h2>تبدأ خلال 48 ساعة وتسجيلها ما زال مفتوحًا</h2><ul>{alerts.starting_open.map(a =>
        <li key={a.offering_id}><Link href={`/admin/enrollments/${a.offering_id}`}>{a.course_title}</Link> — تبدأ {makkahDate(a.starts_at)}، {n(a.occupied)} من {n(a.capacity)}</li>)}</ul></div>}
      {alerts.undelivered.length > 0 && <div className="enrollment-alert" role="note"><h2>جلسات انتهى وقتها دون «بدء» مسجّل</h2><ul>{alerts.undelivered.map(a =>
        <li key={a.id}><Link href={`/admin/training/offerings/${a.offering_id}?tab=learners`}>{a.course_title}</Link> — {a.title} (انتهت {makkahDate(a.ends_at)}){a.problem === 'not_ended' ? '، بدأت ولم تُنهَ' : ''}</li>)}</ul></div>}
    </section>}
    <SectionTabs label="عروض الدفعات" current={dashboardHref({ ...search, n: undefined })} tabs={STATUS_OPTIONS.map(([value, label]) => ({ href: dashboardHref({ ...search, status: value, n: undefined }), label: value ? label : 'كل الدفعات' }))} />
    <FilterBar action="/admin/enrollments" submitLabel="تصفية" hidden={{ quick: search.quick || undefined, status: search.status || undefined, cols: showAll ? 'all' : undefined }}
      search={{ name: 'q', label: 'اسم الدورة', value: search.q, placeholder: 'ابحث باسم الدورة' }}
      primary={[
        { kind: 'select', name: 'course', label: 'الدورة', value: search.course, options: [{ value: '', label: 'كل الدورات' }, ...result.options.courses.map(c => ({ value: c.id, label: c.title }))] },
      ]}
      extra={[
        { kind: 'select', name: 'trainer', label: 'المدرب', value: search.trainer, options: [{ value: '', label: 'كل المدربين' }, ...result.options.trainers.map(t => ({ value: t.id, label: t.name }))] },
        { kind: 'date', name: 'from', label: 'يبدأ من تاريخ', value: search.from },
        { kind: 'date', name: 'to', label: 'إلى تاريخ', value: search.to },
      ]} />
    {search.quick && <p className="hint">التصفية السريعة: <strong>{quickLabel(search.quick)}</strong>، <Link prefetch={false} href={dashboardHref({ ...search, quick: '', n: undefined })}>إلغاء</Link></p>}
    {!search.from && <p className="hint">تُعرض الدفعات التي انتهت خلال آخر 90 يومًا أو لم تنتهِ بعد؛ حدّد «يبدأ من تاريخ» ضمن «فلاتر إضافية» لعرض الأقدم.</p>}
    {result.total > DASHBOARD_EXPORT_CAP && <p className="hint" role="note">يضم الجدول {count(result.total, 'offering')}، والتصدير يتوقف عند {n(DASHBOARD_EXPORT_CAP)} صف؛ ضيّق التصفية ليشمل التصدير كل ما تحتاجه.</p>}
    <div className="ui-table-tools"><ButtonLink variant="ghost" size="sm" href={columnsHref}>{showAll ? 'الأعمدة: الأساسية' : 'الأعمدة: عرض الكل'}</ButtonLink></div>
    {result.rows.length > 0
      ? <><BulkBar rows={result.rows.map(r => ({ id: r.id, course_title: r.course_title, status: r.status, starts_at: r.starts_at, ends_at: r.ends_at }))} trainers={result.options.trainers} canAssign={canAssign} canClose={canClose} />
        <OfferingsTable selectable={canAssign || canClose} rows={result.rows} serverNow={result.now} showAll={showAll} caption="جدول الدفعات مرتبًا بالأقرب إغلاقًا للتسجيل"
          footer={<ListFooter shown={result.rows.length} total={result.total} moreHref={result.has_more && search.n < DASHBOARD_MAX ? dashboardHref({ ...base, n: search.n + DASHBOARD_PAGE }) : null} />} /></>
      : <EmptyState text="لا توجد دفعات مطابقة." action={filtered ? <ButtonLink variant="secondary" href="/admin/enrollments">مسح التصفية</ButtonLink> : undefined} />}
    {result.has_more && search.n >= DASHBOARD_MAX && <p className="hint" role="note">يعرض الجدول أول {count(DASHBOARD_MAX, 'offering')}؛ ضيّق التصفية (التاريخ أو الدورة أو الحالة) لعرض الباقي.</p>}
  </>;
}
