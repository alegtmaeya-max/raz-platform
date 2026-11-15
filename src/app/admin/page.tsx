import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS, type StaffRole } from '@/lib/access/types';
const descriptions: Record<StaffRole, string> = {
  system_admin: 'إدارة حسابات الموظفين، وتحديد أدوارهم، ومراجعة إجراءات الوصول.',
  training_admin: 'إدارة الدورات والدفعات، وتنظيم الجلسات وإسناد المدربين، ومراجعة المحتوى قبل نشره.',
  trainer: 'مراجعة الدفعات المسندة إليك، ومواعيد الجلسات ومتطلبات إكمال التدريب.',
  finance: 'مساحتك لمتابعة العمليات المالية ضمن الصلاحيات الممنوحة. ستظهر المعاملات عند إتاحة خدمة الدفع.',
  support: 'مساحتك لمتابعة طلبات المتدربين المسندة إليك. ستظهر الطلبات عند إتاحة خدمة الدعم.',
};
export default async function WorkspaceHome() {
  const { context } = await requireStaff();
  return <><div className="page-heading"><span className="eyebrow">أهلًا بك في فريق راز</span><h1>مساحة عملك</h1><p>تظهر هنا المهام والخدمات المتاحة لحسابك.</p></div>
    <div className="workspace-cards">{context.roles.map((role) => <section className="panel" key={role}><h2>{ROLE_LABELS[role]}</h2><p>{descriptions[role]}</p>{role === 'system_admin' && <div className="actions"><Link className="button" href="/admin/accounts">إدارة الحسابات</Link><Link href="/admin/audit">مراجعة السجل</Link></div>}{role === 'training_admin' && <div className="actions"><Link className="button" href="/admin/training">فتح إدارة التدريب</Link><Link href="/admin/training/courses">الدورات والدفعات</Link></div>}{role === 'trainer' && <div className="actions"><Link className="button" href="/trainer">دفعاتي كمدرب</Link></div>}</section>)}</div>
    {context.roles.includes('system_admin') && !context.roles.includes('training_admin') && <section className="notice workspace-note"><strong>إدارة التدريب جاهزة للتفعيل لحسابك</strong><p>امنح حسابك دور «إدارة التدريب» لبدء إضافة التصنيفات والمدربين والدورات والدفعات.</p><div className="actions"><Link className="button" href="/admin/accounts#training-access">تفعيل إدارة التدريب لحسابي</Link></div></section>}
    <section className="notice workspace-note"><strong>أمان حسابك</strong><p>استخدم كلمة مرور قوية وغيّرها من صفحة أمان الحساب عند الحاجة، وسجّل الخروج من الأجهزة المشتركة.</p><Link href="/admin/security">أمان الحساب</Link></section>
  </>;
}
