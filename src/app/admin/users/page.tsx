import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { readRoles } from '@/lib/access/roles-server';
import { makkahDate } from '@/components/training/display';
import { USER_PAGE_SIZE, parseUserSearch, userSearchHref, type UserKind, type UserSearch } from '@/lib/admin-users/input';
import { formatNumber } from '@/lib/format/plural';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { DataTable, ListFooter, Ltr, NameCell, RowLink, type Column } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { RowActions } from '@/components/ui/row-actions';
import { SectionTabs } from '@/components/ui/section-tabs';
import { learnerViewLinks, teamLinks } from '@/lib/access/navigation';
import { productModulesEnabled } from '@/lib/product/config';
import '@/components/users/user-admin.css';
export const metadata = { title: 'المستخدمون' };
export const dynamic = 'force-dynamic';
type Row = { user_id: string; full_name: string | null; email: string | null; phone: string | null; status: string; roles: string[]; last_sign_in_at: string | null; must_change_password: boolean };
type Result = { users: Row[]; total: number; page: number; page_size: number };
type Closure = { user_id: string; full_name: string | null; email: string | null; requested_at: string; note: string };
const KINDS: Array<[UserKind, string]> = [['all', 'الجميع'], ['staff', 'فريق العمل'], ['trainee', 'المتدربون'], ['trainer', 'المدربون']];

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db, context } = await requireStaff('users.view');
  const search = parseUserSearch(await searchParams);
  // The trainees list lives in «المتدربون» for anyone who may open it; role and status filters exist only here, so they keep this page.
  if (search.kind === 'trainee' && !search.role && search.status === 'all' && learnerViewLinks(context, productModulesEnabled()).length > 0) redirect(search.q ? `/admin/learners?q=${encodeURIComponent(search.q)}` : '/admin/learners');
  const { roles } = await readRoles('users.view');
  const labels = new Map(roles.map((r) => [r.name, r.label]));
  const { data, error } = await db.rpc('admin_users_search', { search_text: search.q, kind: search.kind, role_filter: search.role, status_filter: search.status, page_number: search.page, page_size: USER_PAGE_SIZE });
  if (error) throw new Error('Users could not be loaded');
  const result = data as Result | null;
  if (!result || !Array.isArray(result.users)) throw new Error('Users could not be loaded');
  const canManage = context.roles.includes('system_admin') || context.permissions.includes('users.manage');
  // A failure here must not hide the user list itself.
  const closureRead = canManage ? await db.rpc('account_closure_list') : null;
  const closures = closureRead && !closureRead.error && Array.isArray(closureRead.data) ? closureRead.data as Closure[] : [];
  const lastPage = Math.max(1, Math.ceil(result.total / result.page_size));
  const first = (result.page - 1) * result.page_size + 1;
  const link = (patch: Partial<UserSearch>) => userSearchHref({ ...search, ...patch, page: patch.page ?? 1 });
  const filtered = Boolean(search.q || search.role || search.status !== 'all');
  // The query orders by name only, so no column offers sorting.
  const columns: Column<Row>[] = [
    { key: 'name', label: 'المستخدم', cell: u => <NameCell primary={<RowLink href={`/admin/users/${u.user_id}`}>{u.full_name || (u.email ? <Ltr value={u.email} /> : 'حساب دون اسم')}</RowLink>}
      secondary={<>{u.full_name ? (u.email ? <Ltr value={u.email} /> : 'لا بريد') : null}{u.phone && <Ltr value={u.phone} />}</>} /> },
    { key: 'roles', label: 'الدور', cell: u => u.roles.length ? <span className="ui-badges">{u.roles.map(r => <Badge key={r}>{labels.get(r) ?? r}</Badge>)}</span> : <span className="hint">متدرب</span> },
    { key: 'status', label: 'الحالة', cell: u => <span className="ui-badges"><Badge tone={u.status === 'active' ? 'success' : 'neutral'}>{u.status === 'active' ? 'نشط' : u.status === 'archived' ? 'مؤرشف' : 'معطّل'}</Badge>
      {!u.full_name && <Badge tone="warning">الملف غير مكتمل</Badge>}
      {u.must_change_password && <Badge tone="warning">بانتظار تغيير كلمة المرور</Badge>}</span> },
    { key: 'last', label: 'آخر دخول', cell: u => u.last_sign_in_at ? <span className="num">{makkahDate(u.last_sign_in_at)}</span> : <span className="hint">لم يدخل بعد</span> },
    { key: 'actions', label: 'الإجراءات', hideLabel: true, align: 'end', cell: u => <RowActions><ButtonLink variant="ghost" size="sm" href={`/admin/users/${u.user_id}`}>فتح</ButtonLink></RowActions> },
  ];
  return <>
    <PageHeader title="المستخدمون" total={result.total} description="كل الحسابات: فريق العمل والمدربون والمتدربون. ابحث، وافتح الحساب لتعديله."
      action={<>{search.kind === 'trainee' && <ButtonLink variant="secondary" href={userSearchHref({ q: search.q, status: search.status }, '/admin/users/export')}>تصدير المتدربين CSV</ButtonLink>}
        {canManage && <ButtonLink href="/admin/users/new">إنشاء حساب</ButtonLink>}</>} />
    <nav className="user-tabs" aria-label="نوع الحساب">{KINDS.map(([kind, label]) => <Link key={kind} prefetch={false} href={link({ kind })} aria-current={search.kind === kind ? 'page' : undefined}>{label}</Link>)}</nav>
    <SectionTabs label="الفريق والأدوار" tabs={teamLinks(context)} current="/admin/users" />
    {closures.length > 0 && <section className="panel closure-requests" aria-labelledby="closure-requests-title">
      <h2 id="closure-requests-title">طلبات إلغاء الحساب ({formatNumber(closures.length)})</h2>
      <p className="hint">افتح الحساب، ثم استخدم «حذف أو أرشفة الحساب».</p>
      <ul>{closures.map(item => <li key={item.user_id}><Link href={`/admin/users/${item.user_id}`}>{item.full_name || item.email || 'حساب دون اسم'}</Link>، {makkahDate(item.requested_at)}
        {item.note && <p className="hint closure-note">{item.note}</p>}</li>)}</ul>
    </section>}
    <FilterBar action="/admin/users" clearHref={link({ q: '', role: '', status: 'all' })} hidden={{ kind: search.kind === 'all' ? undefined : search.kind }}
      search={{ name: 'q', label: 'الاسم أو البريد أو الجوال', value: search.q, placeholder: 'ابحث عن مستخدم' }}
      primary={[
        { kind: 'select', name: 'role', label: 'الدور', value: search.role, options: [{ value: '', label: 'كل الأدوار' }, ...roles.map(r => ({ value: r.name, label: r.label }))] },
        { kind: 'select', name: 'status', label: 'الحالة', value: search.status === 'all' ? '' : search.status, options: [{ value: '', label: 'الكل' }, { value: 'active', label: 'نشط' }, { value: 'disabled', label: 'معطّل' }, { value: 'archived', label: 'المؤرشفة' }] },
      ]} />
    <DataTable caption="قائمة المستخدمين" columns={columns} rows={result.users} rowKey={u => u.user_id}
      empty={<EmptyState text={filtered ? 'لا يوجد مستخدمون يطابقون التصفية.' : 'لا يوجد مستخدمون في هذا القسم.'} action={filtered ? <ButtonLink variant="secondary" href={link({ q: '', role: '', status: 'all' })}>مسح التصفية</ButtonLink> : undefined} />}
      footer={<ListFooter from={first} shown={result.users.length} total={result.total} previousHref={result.page > 1 ? link({ page: result.page - 1 }) : null} nextHref={result.page < lastPage ? link({ page: result.page + 1 }) : null} />} />
  </>;
}
