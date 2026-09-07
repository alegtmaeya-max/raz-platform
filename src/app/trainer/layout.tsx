import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { signOut } from '@/lib/access/actions';
import '../admin/workspace.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'مساحة المدرب' };
export default async function TrainerLayout({ children }: { children: React.ReactNode }) {
  await requireStaff('trainer');
  return <main id="main" className="container section workspace"><aside className="workspace-sidebar"><span className="eyebrow">مساحة المدرب</span><h2>فريق التدريب</h2><nav aria-label="أقسام المدرب"><Link href="/trainer">دفعاتي</Link><Link href="/admin">مساحة العمل</Link><Link href="/admin/security">أمان الحساب</Link></nav><form action={signOut}><button className="button secondary">تسجيل الخروج</button></form></aside><div className="workspace-content">{children}</div></main>;
}
