import Link from 'next/link';
import { redirect } from 'next/navigation';
import { serverSupabase } from '@/lib/supabase/server';
import { signOut } from './sign-out';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'دوراتي' };
type Enrollment = { id: string; status: string; offering: { course: { title: string; slug: string } | null } | null };
export default async function MyCourses() {
  const db = await serverSupabase();
  if (!db) redirect('/access');
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) redirect('/access');
  const { data, error } = await db.from('enrollments').select('id,status,offering:offerings(course:courses(title,slug))').eq('learner_id', user.id);
  if (error) throw new Error('Could not load enrollments');
  const enrollments = (data ?? []) as unknown as Enrollment[];
  return <main id="main" className="container section"><div className="section-heading"><h1>دوراتي</h1><form action={signOut}><button className="button secondary">تسجيل الخروج</button></form></div>{enrollments.length ? <div className="course-grid">{enrollments.map((item) => <article className="panel" key={item.id}><h2>{item.offering?.course?.title ?? 'الدورة التدريبية'}</h2><p>{({ pending: 'بانتظار تأكيد التسجيل', active: 'التسجيل مؤكد', cancelled: 'ملغي', completed: 'مكتمل' })[item.status] ?? 'قيد المراجعة'}</p>{item.offering?.course && <Link href={`/courses/${item.offering.course.slug}`}>تفاصيل الدورة</Link>}</article>)}</div> : <div className="empty"><h2>لا توجد دورات مسجلة بعد</h2><p>ستظهر دوراتك هنا بعد تأكيد تسجيلك.</p><Link className="button" href="/courses">استعرض الدورات</Link></div>}</main>;
}
