import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { readRoles } from '@/lib/access/roles-server';
import { AccountControls } from '@/components/account-controls';
import { ACCOUNT_SEARCH_LIMIT, accountSearchHref, parseAccountSearch, type AccountSearchParams } from '@/lib/access/account-search';
export const metadata = { title: 'الفريق والصلاحيات' };
type Account = { user_id: string; full_name: string | null; email: string | null; status: string; roles: string[]; created_at: string };
type AccountSearchResult = { accounts: Account[]; total: number; page: number; page_size: number };
export default async function AccountsPage({ searchParams }: { searchParams: Promise<AccountSearchParams> }) {
  const { db, context } = await requireStaff('users.view');
  const { roles } = await readRoles('users.view');
  const roleLabels = new Map(roles.map((r) => [r.name, r.label]));
  const grantable = roles.filter((r) => r.active).map((r) => ({ name: r.name, label: r.label }));
  const canManageRoles = context.roles.includes('system_admin') || context.permissions.includes('roles.manage');
  const { q, page, pageSize } = parseAccountSearch(await searchParams);
  const { data, error } = await db.rpc('admin_search_accounts', { search_text: q, page_number: page, page_size: pageSize });
  if (error) throw new Error('Accounts could not be loaded');
  const result = data as AccountSearchResult | null;
  if (!result || !Array.isArray(result.accounts)) throw new Error('Account search could not be loaded');
  const { accounts, total } = result;
  const lastPage = Math.max(1, Math.ceil(total / result.page_size));
  const outOfRange = page > lastPage;
  const number = (value: number) => value.toLocaleString('ar-SA');
  return <><div className="page-heading"><span className="eyebrow">إدارة الوصول</span><h1>الفريق والصلاحيات</h1><p>من يستطيع الدخول إلى لوحة التحكم، وماذا يستطيع كل شخص أن يفعل. امنح كل عضو ما يحتاجه فقط.</p></div>
    <section className="panel team-guide" aria-labelledby="team-guide-heading">
      <h2 id="team-guide-heading">إضافة عضو جديد للفريق</h2>
      <ol className="team-steps">
        <li><b aria-hidden="true">١</b><span><strong>يُنشئ حسابه</strong><small>من صفحة <Link href="/access">دخول المتدرب</Link> ببريد العمل وكلمة مرور.</small></span></li>
        <li><b aria-hidden="true">٢</b><span><strong>ابحث عنه هنا</strong><small>اكتب بريده في مربع البحث أدناه.</small></span></li>
        <li><b aria-hidden="true">٣</b><span><strong>امنحه دوره</strong><small>من «تعديل الصلاحيات» في بطاقته، ثم يدخل من «دخول لوحة التحكم».</small></span></li>
      </ol>
      <details className="team-roles"><summary>ماذا يستطيع كل دور؟</summary><dl>{roles.filter((r) => r.active).map(role => <div key={role.name}><dt>{role.label}</dt><dd>{role.description || 'دور مخصص'}</dd></div>)}</dl>{canManageRoles && <p><Link href="/admin/roles">إنشاء دور جديد أو تعديل صلاحيات دور</Link></p>}</details>
    </section>
    {!context.mfa_recent && <div className="notice workspace-note"><p>سجّل الدخول مجددًا قبل تعديل حساب أو صلاحية.</p><Link href="/staff/access">تسجيل الدخول</Link></div>}
    <section className="panel account-search workspace-note" aria-labelledby="account-search-heading">
      <h2 id="account-search-heading">ابحث عن عضو أو حساب</h2>
      <form className="workspace-toolbar" action="/admin/accounts" method="get">
        <div className="account-search-field"><label htmlFor="account-search">الاسم أو البريد الإلكتروني</label><input id="account-search" type="search" name="q" dir="auto" defaultValue={q} key={q} maxLength={ACCOUNT_SEARCH_LIMIT} placeholder="name@example.com" /></div>
        <button type="submit" className="button">بحث</button>
        {q && <Link href="/admin/accounts" className="button secondary">مسح البحث</Link>}
        <Link href={accountSearchHref(context.user_id)} className="button secondary">عرض حسابي</Link>
      </form>
      
    </section>
    <p className="hint workspace-note">{accounts.length ? `عرض ${number((page - 1) * result.page_size + 1)}–${number((page - 1) * result.page_size + accounts.length)} من ${number(total)} حساب` : `عدد الحسابات${q ? ' المطابقة للبحث' : ''}: ${number(total)}`}</p>
    <div className="account-list workspace-note">{accounts.length ? accounts.map((account) => <article className="panel" key={account.user_id}>
      <h2>{account.full_name || 'حساب دون اسم مكتمل'}</h2>{account.email && <p><bdi>{account.email}</bdi></p>}
      <div className="account-meta"><span className={`role-badge ${account.status === 'active' ? '' : 'disabled'}`}>{account.status === 'active' ? 'مفعّل' : 'موقوف'}</span>{account.roles.filter((role) => roleLabels.has(role)).map((role) => <span key={role} className="role-badge">{roleLabels.get(role)}</span>)}{account.user_id === context.user_id && <span className="hint">حسابك الحالي</span>}</div>
      <details className="account-id"><summary>المعرّف التقني</summary><bdi>{account.user_id}</bdi></details><AccountControls userId={account.user_id} active={account.status === 'active'} roles={grantable} />
    </article>) : <section className="empty"><h2>{outOfRange ? 'هذه الصفحة خارج نطاق النتائج' : q ? 'لا توجد حسابات مطابقة' : 'لا توجد حسابات للعرض'}</h2><p>{outOfRange ? 'انتقل إلى الصفحة الأولى لعرض الحسابات المتاحة.' : q ? 'جرّب جزءًا من الاسم أو البريد، أو أدخل معرف الحساب كاملًا.' : 'ستظهر الحسابات بعد تهيئتها والتحقق من هوية أصحابها.'}</p>{(q || outOfRange) && <Link className="button secondary" href={outOfRange ? accountSearchHref(q) : '/admin/accounts'}>{outOfRange ? 'الصفحة الأولى' : 'عرض جميع الحسابات'}</Link>}</section>}</div>
    {lastPage > 1 && !outOfRange && <nav className="workspace-pagination workspace-note" aria-label="صفحات الحسابات">
      {page > 1 ? <Link className="button secondary" href={accountSearchHref(q, page - 1)}>الصفحة السابقة</Link> : <span />}
      <span>الصفحة {number(page)} من {number(lastPage)}</span>
      {page < lastPage ? <Link className="button secondary" href={accountSearchHref(q, page + 1)}>الصفحة التالية</Link> : <span />}
    </nav>}
  </>;
}
