import { requireStaff } from '@/lib/access/server';
import { signOut } from '@/lib/access/actions';
import { ChangePassword } from '@/components/change-password';
export const metadata = { title: 'أمان حساب العمل' };
export default async function SecurityPage() {
  await requireStaff();
  return <><div className="page-heading"><span className="eyebrow">حساب العمل</span><h1>الأمان والجلسة</h1><p>يدخل فريق العمل ببريد العمل وكلمة المرور. حافظ على كلمة مرور قوية ولا تشاركها.</p></div>
    <section className="panel"><h2>تغيير كلمة المرور</h2><ChangePassword /></section>
    <section className="panel workspace-note"><h2>إنهاء الجلسة</h2><p>يسحب تسجيل الخروج وصول هذه الجلسة إلى بيانات المنصة. إذا نسيت كلمة المرور، اطلب استعادتها من مسؤول المركز.</p><form className="actions" action={signOut}><button className="button secondary">تسجيل الخروج</button></form></section>
  </>;
}
