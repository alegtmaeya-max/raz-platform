import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS, isStaffRole } from '@/lib/access/types';
import { AccountControls } from '@/components/account-controls';
import { TrainingAccessCard } from '@/components/training-access-card';
import { ACCOUNT_SEARCH_LIMIT, accountSearchHref, parseAccountSearch, type AccountSearchParams } from '@/lib/access/account-search';
export const metadata = { title: 'الحسابات والصلاحيات' };
type Account = { user_id: string; full_name: string | null; email: string | null; status: string; roles: string[]; created_at: string };
type AccountSearchResult = { accounts: Account[]; total: number; page: number; page_size: number };
export default async function AccountsPage({ searchParams }: { searchParams: Promise<AccountSearchParams> }) {
  const { db, context } = await requireStaff('system_admin');
  const { q, page, pageSize } = parseAccountSearch(await searchParams);
  const { data, error } = await db.rpc('admin_search_accounts', { search_text: q, page_number: page, page_size: pageSize });
  if (error) throw new Error('Accounts could not be loaded');
  const result = data as AccountSearchResult | null;
  if (!result || !Array.isArray(result.accounts)) throw new Error('Account search could not be loaded');
  const { accounts, total } = result;
  const lastPage = Math.max(1, Math.ceil(total / result.page_size));
  const outOfRange = page > lastPage;
  const number = (value: number) => value.toLocaleString('ar-SA');
  return <><div className="page-heading"><span className="eyebrow">إدارة الوصول</span><h1>الحسابات والصلاحيات</h1><p>امنح الموظف الأدوار التي يحتاجها فقط، ووثّق سبب كل تغيير.</p></div>
    <TrainingAccessCard userId={context.user_id} enabled={context.roles.includes('training_admin')} mfaRecent={context.mfa_recent} />
    {!context.mfa_recent && <div className="notice workspace-note"><p>سجّل الدخول مجددًا قبل تعديل حساب أو صلاحية.</p><Link href="/staff/access">تسجيل الدخول</Link></div>}
    <section className="panel account-search workspace-note" aria-labelledby="account-search-heading">
      <h2 id="account-search-heading">ابحث عن حساب</h2>
      <form className="workspace-toolbar" action="/admin/accounts" method="get">
        <div className="account-search-field"><label htmlFor="account-search">الاسم أو البريد الإلكتروني أو معرف الحساب</label><input id="account-search" type="search" name="q" dir="auto" defaultValue={q} key={q} maxLength={ACCOUNT_SEARCH_LIMIT} placeholder="اكتب بيانات الحساب" /></div>
        <button type="submit" className="button">بحث</button>
        {q && <Link href="/admin/accounts" className="button secondary">مسح البحث</Link>}
        <Link href={accountSearchHref(context.user_id)} className="button secondary">عرض حسابي</Link>
      </form>
      <p className="hint">إنشاء الموظفين واستعادة هويتهم يتمان بإجراء موثق لدى مسؤول المركز.</p>
    </section>
    <p className="hint workspace-note">{accounts.length ? `عرض ${number((page - 1) * result.page_size + 1)}–${number((page - 1) * result.page_size + accounts.length)} من ${number(total)} حساب` : `عدد الحسابات${q ? ' المطابقة للبحث' : ''}: ${number(total)}`}</p>
    <div className="account-list workspace-note">{accounts.length ? accounts.map((account) => <article className="panel" key={account.user_id}>
      <h2>{account.full_name || 'حساب دون اسم مكتمل'}</h2>{account.email && <p><bdi>{account.email}</bdi></p>}
      <div className="account-meta"><span className={`role-badge ${account.status === 'active' ? '' : 'disabled'}`}>{account.status === 'active' ? 'مفعّل' : 'موقوف'}</span>{account.roles.filter(isStaffRole).map((role) => <span key={role} className="role-badge">{ROLE_LABELS[role]}</span>)}{account.user_id === context.user_id && <span className="hint">حسابك الحالي</span>}</div>
      <p className="account-id">معرف الحساب: <bdi>{account.user_id}</bdi></p><AccountControls userId={account.user_id} active={account.status === 'active'} />
    </article>) : <section className="empty"><h2>{outOfRange ? 'هذه الصفحة خارج نطاق النتائج' : q ? 'لا توجد حسابات مطابقة' : 'لا توجد حسابات للعرض'}</h2><p>{outOfRange ? 'انتقل إلى الصفحة الأولى لعرض الحسابات المتاحة.' : q ? 'جرّب جزءًا من الاسم أو البريد، أو أدخل معرف الحساب كاملًا.' : 'ستظهر الحسابات بعد تهيئتها والتحقق من هوية أصحابها.'}</p>{(q || outOfRange) && <Link className="button secondary" href={outOfRange ? accountSearchHref(q) : '/admin/accounts'}>{outOfRange ? 'الصفحة الأولى' : 'عرض جميع الحسابات'}</Link>}</section>}</div>
    {lastPage > 1 && !outOfRange && <nav className="workspace-pagination workspace-note" aria-label="صفحات الحسابات">
      {page > 1 ? <Link className="button secondary" href={accountSearchHref(q, page - 1)}>الصفحة السابقة</Link> : <span />}
      <span>الصفحة {number(page)} من {number(lastPage)}</span>
      {page < lastPage ? <Link className="button secondary" href={accountSearchHref(q, page + 1)}>الصفحة التالية</Link> : <span />}
    </nav>}
  </>;
}
