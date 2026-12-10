import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { makkahDate } from '@/components/training/display';
import { ENROLLMENT_STATUS_OPTIONS, LEARNER_EXPORT_CAP, LEARNER_PAGE_SIZE, learnerHref, parseLearnerSearch, staffRolesLabel } from '@/lib/learners/input';
import '@/components/users/user-admin.css';
export const metadata = { title: 'المتدربون' };
export const dynamic = 'force-dynamic';
type Row = { staff_roles: string[]; user_id: string; sort_name: string; full_name: string | null; email: string | null; phone: string | null; status: string; last_sign_in_at: string | null; enrollments: number; certificates: number; last_activity: string | null };
type Result = { learners: Row[]; total: number; has_more: boolean; next: { name: string; id: string } | null; options: { courses: Array<{ id: string; title: string }>; offerings: Array<{ id: string; course_id: string; title: string; starts_at: string }> } };

export default async function LearnersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db } = await requireStaff('registrations.manage');
  const search = parseLearnerSearch(await searchParams);
  const { data, error } = await db.rpc('learners_list', { search_text: search.q, course_filter: search.course || null, offering_filter: search.offering || null,
    status_filter: search.status, cursor_name: search.cursor?.name ?? null, cursor_id: search.cursor?.id ?? null, page_size: LEARNER_PAGE_SIZE });
  const result = data as Result | null;
  if (error || !result || !Array.isArray(result.learners)) throw new Error('Learners could not be loaded');
  const number = (n: number) => n.toLocaleString('ar-SA');
  const filtered = Boolean(search.q || search.course || search.offering || search.status);
  const offerings = search.course ? result.options.offerings.filter(o => o.course_id === search.course) : result.options.offerings;
  const reset = { ...search, cursor: null };
  return <><div className="page-heading"><span className="eyebrow">التسجيل والمتدربون</span><h1>المتدربون</h1>
    <p>كل حسابات المتدربين، ومعهم أي عضو في الفريق (مدرب أو غيره) مسجَّل في دورة. ابحث بالاسم أو البريد أو الجوال، وصفِّ بالدورة أو الدفعة أو حالة التسجيل، وافتح المتدرب لترى كل ما يخصه.</p></div>
    <div className="actions"><a className="button secondary" href={learnerHref(reset, '/admin/learners/export')}>تصدير القائمة الحالية CSV</a></div>
    {result.total > LEARNER_EXPORT_CAP && <p className="hint" role="note">القائمة تضم {number(result.total)} حسابًا، والتصدير يتوقف عند {number(LEARNER_EXPORT_CAP)} صف؛ ضيّق التصفية ليشمل التصدير كل ما تحتاجه.</p>}
    <form className="panel user-filters" action="/admin/learners" method="get" aria-label="تصفية المتدربين">
      <div><label htmlFor="learner-q">الاسم أو البريد أو الجوال</label><input id="learner-q" type="search" name="q" dir="auto" defaultValue={search.q} maxLength={160} /></div>
      <div><label htmlFor="learner-course">الدورة</label><select id="learner-course" name="course" defaultValue={search.course}><option value="">كل الدورات</option>
        {result.options.courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></div>
      <div><label htmlFor="learner-offering">الدفعة</label><select id="learner-offering" name="offering" defaultValue={search.offering}><option value="">كل الدفعات</option>
        {offerings.map(o => <option key={o.id} value={o.id}>{o.title} — {makkahDate(o.starts_at)}</option>)}</select></div>
      <div><label htmlFor="learner-status">حالة التسجيل</label><select id="learner-status" name="status" defaultValue={search.status}>
        {ENROLLMENT_STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      <button className="button" type="submit">بحث</button>
      {filtered && <Link className="button secondary" href="/admin/learners">مسح التصفية</Link>}
    </form>
    <p className="hint" aria-live="polite">{result.learners.length ? `${number(result.total)} متدربًا${filtered ? ' يطابقون التصفية' : ''}` : 'لا توجد نتائج.'}</p>
    <div className="user-table">{result.learners.map(l => <article className="panel user-row" key={l.user_id}>
      <h2><Link className="user-link" href={`/admin/learners/${l.user_id}`}>{l.full_name || 'حساب دون اسم'}</Link></h2>
      <p>{l.email ? <bdi>{l.email}</bdi> : 'لا بريد'}{l.phone ? <> · <bdi>{l.phone}</bdi></> : null}</p>
      <div className="user-meta"><span className={`role-badge ${l.status === 'active' ? '' : 'disabled'}`}>{l.status === 'active' ? 'نشط' : 'معطّل'}</span>
        {l.staff_roles.length > 0 && <span className="role-badge">فريق العمل · {staffRolesLabel(l.staff_roles)}</span>}<span className="role-badge">التسجيلات: {number(l.enrollments)}</span><span className="role-badge">الشهادات: {number(l.certificates)}</span>
        <span className="hint">{l.last_activity ? `آخر نشاط: ${makkahDate(l.last_activity)}` : 'لا نشاط بعد'}</span></div>
    </article>)}</div>
    <nav className="actions" aria-label="الصفحات">
      {search.cursor && <Link className="button secondary" href={learnerHref(reset)}>أول القائمة</Link>}
      {result.has_more && result.next && <Link className="button secondary" href={learnerHref({ ...search, cursor: result.next })}>التالي</Link>}</nav>
  </>;
}
