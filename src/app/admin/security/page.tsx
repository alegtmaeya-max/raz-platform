import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { signOut } from '@/lib/access/actions';
export const metadata = { title: 'أمان حساب العمل' };
export default async function SecurityPage() {
  const { context } = await requireStaff();
  return <><div className="page-heading"><span className="eyebrow">حساب العمل</span><h1>الأمان والجلسة</h1><p>تتطلب إجراءات الحسابات والصلاحيات تحققًا إضافيًا حديثًا.</p></div>
    <section className="panel"><h2>تطبيق المصادقة</h2><p>{context.mfa_recent ? 'التحقق الإضافي حديث، ويمكنك تنفيذ الإجراءات المصرح بها.' : 'أعد التحقق قبل تنفيذ إجراء حساس على الحسابات أو الصلاحيات.'}</p><div className="actions"><Link className="button" href="/staff/mfa">تأكيد التحقق الآن</Link></div></section>
    <section className="panel workspace-note"><h2>إنهاء الجلسة</h2><p>يسحب تسجيل الخروج وصول هذه الجلسة إلى بيانات المنصة. إذا فقدت جهاز المصادقة، اطلب استعادة موثقة من مسؤول المركز.</p><form className="actions" action={signOut}><button className="button secondary">تسجيل الخروج</button></form></section>
  </>;
}
