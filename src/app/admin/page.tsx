import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS, type StaffRole } from '@/lib/access/types';
const descriptions: Record<StaffRole, string> = {
  system_admin: 'إدارة حسابات الموظفين، وتحديد أدوارهم، ومراجعة إجراءات الوصول.',
  training_admin: 'مساحتك لتنظيم الدورات والدفعات ومتابعة المتدربين. ستظهر الخدمات التدريبية عند إتاحتها.',
  trainer: 'مساحتك للدفعات المسندة إليك ومتابعة أعمال التدريب. ستظهر الدفعات عند إسنادها وإتاحة خدماتها.',
  finance: 'مساحتك لمتابعة العمليات المالية ضمن الصلاحيات الممنوحة. ستظهر المعاملات عند إتاحة خدمة الدفع.',
  support: 'مساحتك لمتابعة طلبات المتدربين المسندة إليك. ستظهر الطلبات عند إتاحة خدمة الدعم.',
};
export default async function WorkspaceHome() {
  const { context } = await requireStaff();
  return <><div className="page-heading"><span className="eyebrow">أهلًا بك في فريق راز</span><h1>مساحة عملك</h1><p>تظهر هنا المهام والخدمات المتاحة لحسابك.</p></div>
    <div className="workspace-cards">{context.roles.map((role) => <section className="panel" key={role}><h2>{ROLE_LABELS[role]}</h2><p>{descriptions[role]}</p>{role === 'system_admin' && <div className="actions"><Link className="button" href="/admin/accounts">إدارة الحسابات</Link><Link href="/admin/audit">مراجعة السجل</Link></div>}</section>)}</div>
    <section className="notice workspace-note"><strong>حسابك محمي بالتحقق الإضافي</strong><p>يمكنك إعادة تأكيد المصادقة قبل تعديل الصلاحيات أو إيقاف حساب.</p><Link href="/admin/security">أمان الحساب</Link></section>
  </>;
}
