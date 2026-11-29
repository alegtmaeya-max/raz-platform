import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { readRoles } from '@/lib/access/roles-server';
import { makkahDate } from '@/components/training/display';
import { USER_PAGE_SIZE, parseUserSearch, userSearchHref, type UserKind, type UserSearch } from '@/lib/admin-users/input';
import '@/components/users/user-admin.css';
export const metadata = { title: 'المستخدمون' };
export const dynamic = 'force-dynamic';
type Row = { user_id: string; full_name: string | null; email: string | null; phone: string | null; status: string; roles: string[]; last_sign_in_at: string | null; must_change_password: boolean };
type Result = { users: Row[]; total: number; page: number; page_size: number };
const KINDS: Array<[UserKind, string]> = [['all', 'الجميع'], ['staff', 'فريق العمل'], ['trainee', 'المتدربون'], ['trainer', 'المدربون']];

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db, context } = await requireStaff('users.view');
  const search = parseUserSearch(await searchParams);
  const { roles } = await readRoles('users.view');
  const labels = new Map(roles.map((r) => [r.name, r.label]));
  const { data, error } = await db.rpc('admin_users_search', { search_text: search.q, kind: search.kind, role_filter: search.role, status_filter: search.status, page_number: search.page, page_size: USER_PAGE_SIZE });
  if (error) throw new Error('Users could not be loaded');
  const result = data as Result | null;
  if (!result || !Array.isArray(result.users)) throw new Error('Users could not be loaded');
  const canManage = context.roles.includes('system_admin') || context.permissions.includes('users.manage');
  const number = (n: number) => n.toLocaleString('ar-SA');
  const lastPage = Math.max(1, Math.ceil(result.total / result.page_size));
  const first = (result.page - 1) * result.page_size + 1;
  const link = (patch: Partial<UserSearch>) => userSearchHref({ ...search, ...patch, page: patch.page ?? 1 });
  return <><div className="page-heading"><span className="eyebrow">إدارة الوصول</span><h1>المستخدمون</h1>
    <p>كل الحسابات: فريق العمل والمدربون والمتدربون. ابحث، وافتح الحساب لتعديله.</p></div>
    <div className="actions">{canManage && <Link className="button" href="/admin/users/new">إنشاء حساب</Link>}
      {search.kind === 'trainee' && <a className="button secondary" href={userSearchHref({ q: search.q, status: search.status }, '/admin/users/export')}>تصدير المتدربين CSV</a>}</div>
    <nav className="user-tabs" aria-label="نوع الحساب">{KINDS.map(([kind, label]) => <Link key={kind} href={link({ kind })} aria-current={search.kind === kind ? 'page' : undefined}>{label}</Link>)}</nav>
    <form className="panel user-filters" action="/admin/users" method="get">
      <input type="hidden" name="kind" value={search.kind} />
      <div><label htmlFor="user-q">الاسم أو البريد أو الجوال</label><input id="user-q" type="search" name="q" dir="auto" defaultValue={search.q} maxLength={160} /></div>
      <div><label htmlFor="user-role">الدور</label><select id="user-role" name="role" defaultValue={search.role}><option value="">كل الأدوار</option>{roles.map((r) => <option key={r.name} value={r.name}>{r.label}</option>)}</select></div>
      <div><label htmlFor="user-status">الحالة</label><select id="user-status" name="status" defaultValue={search.status}><option value="all">الكل</option><option value="active">نشط</option><option value="disabled">معطّل</option></select></div>
      <button className="button" type="submit">بحث</button>
      {(search.q || search.role || search.status !== 'all') && <Link className="button secondary" href={link({ q: '', role: '', status: 'all' })}>مسح التصفية</Link>}
    </form>
    <p className="hint" aria-live="polite">{result.users.length ? `عرض ${number(first)}–${number(first + result.users.length - 1)} من ${number(result.total)} حساب` : 'لا توجد نتائج.'}</p>
    <div className="user-table">{result.users.map((u) => <article className="panel user-row" key={u.user_id}>
      <h2><Link className="user-link" href={`/admin/users/${u.user_id}`}>{u.full_name || 'حساب دون اسم'}</Link></h2>
      <p>{u.email ? <bdi>{u.email}</bdi> : u.phone ? <bdi>{u.phone}</bdi> : 'لا بريد'}</p>
      <div className="user-meta"><span className={`role-badge ${u.status === 'active' ? '' : 'disabled'}`}>{u.status === 'active' ? 'نشط' : 'معطّل'}</span>
        {u.roles.length ? u.roles.map((r) => <span className="role-badge" key={r}>{labels.get(r) ?? r}</span>) : <span className="hint">متدرب</span>}
        {u.must_change_password && <span className="role-badge disabled">بانتظار تغيير كلمة المرور</span>}
        <span className="hint">{u.last_sign_in_at ? `آخر دخول: ${makkahDate(u.last_sign_in_at)}` : 'لم يدخل بعد'}</span></div>
    </article>)}</div>
    {lastPage > 1 && <nav className="actions" aria-label="الصفحات">
      {result.page > 1 && <Link className="button secondary" href={link({ page: result.page - 1 })}>السابق</Link>}
      <span className="hint">صفحة {number(result.page)} من {number(lastPage)}</span>
      {result.page < lastPage && <Link className="button secondary" href={link({ page: result.page + 1 })}>التالي</Link>}</nav>}
  </>;
}
