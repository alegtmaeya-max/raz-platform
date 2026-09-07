import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS, isStaffRole } from '@/lib/access/types';
import { AccountControls } from '@/components/account-controls';
import { TrainingAccessCard } from '@/components/training-access-card';
export const metadata = { title: 'الحسابات والصلاحيات' };
type Account = { user_id: string; full_name: string | null; email: string | null; status: string; roles: string[]; created_at: string };
export default async function AccountsPage() {
  const { db, context } = await requireStaff('system_admin');
  const { data, error } = await db.rpc('admin_list_accounts');
  if (error) throw new Error('Accounts could not be loaded');
  const accounts = (data ?? []) as Account[];
  return <><div className="page-heading"><span className="eyebrow">إدارة الوصول</span><h1>الحسابات والصلاحيات</h1><p>امنح الموظف الأدوار التي يحتاجها فقط، ووثّق سبب كل تغيير.</p></div>
    <TrainingAccessCard userId={context.user_id} enabled={context.roles.includes('training_admin')} mfaRecent={context.mfa_recent} />
    {!context.mfa_recent && <div className="notice workspace-note"><p>أعد التحقق الإضافي قبل تعديل حساب أو صلاحية.</p><Link href="/staff/mfa">تأكيد التحقق</Link></div>}
    <p className="hint">تعرض القائمة أحدث ٢٠٠ حساب. إنشاء الموظفين واستعادة هويتهم يتمان بإجراء موثق لدى مسؤول المركز.</p>
    <div className="account-list workspace-note">{accounts.length ? accounts.map((account) => <article className="panel" key={account.user_id}>
      <h2>{account.full_name || 'حساب دون اسم مكتمل'}</h2>{account.email && <p dir="ltr">{account.email}</p>}
      <div className="account-meta"><span className={`role-badge ${account.status === 'active' ? '' : 'disabled'}`}>{account.status === 'active' ? 'مفعّل' : 'موقوف'}</span>{account.roles.filter(isStaffRole).map((role) => <span key={role} className="role-badge">{ROLE_LABELS[role]}</span>)}{account.user_id === context.user_id && <span className="hint">حسابك الحالي</span>}</div>
      <p className="account-id">معرف الحساب: <bdi>{account.user_id}</bdi></p><AccountControls userId={account.user_id} active={account.status === 'active'} />
    </article>) : <section className="empty"><h2>لا توجد حسابات للعرض</h2><p>ستظهر الحسابات بعد تهيئتها والتحقق من هوية أصحابها.</p></section>}</div>
  </>;
}
