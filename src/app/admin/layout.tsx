import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { ROLE_LABELS } from '@/lib/access/types';
import { signOut } from '@/lib/access/actions';
import './workspace.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة فريق راز' };
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { context } = await requireStaff();
  const systemAdmin = context.roles.includes('system_admin');
  const trainingAdmin = context.roles.includes('training_admin');
  return <main id="main" className="container section workspace">
    <aside className="workspace-sidebar"><span className="eyebrow">مساحة العمل</span><h2>فريق راز</h2>
      <p className="hint">{context.roles.map((r) => ROLE_LABELS[r]).join('، ')}</p>
      <nav aria-label="أقسام مساحة العمل"><Link href="/admin">نظرة عامة</Link>{trainingAdmin ? <Link href="/admin/training">إدارة التدريب</Link> : systemAdmin ? <Link href="/admin/accounts#training-access">تفعيل إدارة التدريب</Link> : null}{context.roles.includes('trainer') && <Link href="/trainer">دفعاتي كمدرب</Link>}{systemAdmin && <><Link href="/admin/accounts">الحسابات والصلاحيات</Link><Link href="/admin/audit">سجل الإجراءات</Link></>}<Link href="/admin/security">أمان الحساب</Link><Link href="/my-courses">دوراتي كمتدرب</Link></nav>
      <form action={signOut}><button className="button secondary">تسجيل الخروج</button></form>
    </aside><div className="workspace-content">{children}</div>
  </main>;
}
