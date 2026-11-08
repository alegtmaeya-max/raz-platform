import Link from 'next/link';
import {productModulesEnabled} from '@/lib/product/config';
import { requireLearner } from '@/lib/access/server';
import { signOut } from './sign-out';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'دوراتي' };
type Enrollment = { id: string; status: string; offering_id: string; course_title: string; starts_at: string; ends_at: string };
export default async function MyCourses() {
  const { db } = await requireLearner();
  const { data, error } = await db.rpc('training_my_enrollments');
  if (error || !Array.isArray(data)) throw new Error('Could not load enrollments');
  const enrollments = (data ?? []) as unknown as Enrollment[];
  return <main id="main" tabIndex={-1} className="container section"><div className="section-heading"><h1>دوراتي</h1><form action={signOut}><button className="button secondary">تسجيل الخروج</button></form></div>{productModulesEnabled()&&<p><Link href="/my-courses/certificates">شهاداتي</Link> · <Link href="/help">تذاكر الدعم والمتابعة</Link></p>}{enrollments.length ? <div className="course-grid">{enrollments.map((item) => <article className="panel" key={item.id}><h2>{item.course_title}</h2><p>{({ pending: 'بانتظار تأكيد التسجيل', active: 'التسجيل مؤكد', cancelled: 'ملغي', completed: 'مكتمل' })[item.status] ?? 'قيد المراجعة'}</p>{['active', 'completed'].includes(item.status) && <Link href={`/my-courses/${item.offering_id}`}>تفاصيل الدورة والجلسات</Link>}</article>)}</div> : <div className="empty"><h2>لا توجد دورات مسجلة بعد</h2><p>ستظهر دوراتك هنا بعد تأكيد تسجيلك.</p><Link className="button" href="/courses">استعرض الدورات</Link></div>}</main>;
}

