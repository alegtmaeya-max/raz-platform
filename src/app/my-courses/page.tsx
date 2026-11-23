import Link from 'next/link';
import { productModulesEnabled } from '@/lib/product/config';
import { requireLearner } from '@/lib/access/server';
import { formatMakkahDate } from '@/lib/catalog-data';
import { signOut } from './sign-out';
import './my-courses.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'دوراتي' };
type Enrollment = { id: string; status: string; offering_id: string; course_title: string; starts_at: string; ends_at: string };

const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'بانتظار تأكيد التسجيل', tone: 'warning' },
  active: { label: 'التسجيل مؤكد', tone: 'success' },
  cancelled: { label: 'ملغي', tone: 'neutral' },
  completed: { label: 'مكتمل', tone: '' },
};

function phase(item: Enrollment, now: number) {
  if (item.status !== 'active') return null;
  if (Date.parse(item.ends_at) < now) return 'انتهت الدورة';
  if (Date.parse(item.starts_at) <= now) return 'جارية الآن';
  return 'تبدأ قريبًا';
}

export default async function MyCourses() {
  const { db } = await requireLearner();
  const { data, error } = await db.rpc('training_my_enrollments');
  if (error || !Array.isArray(data)) throw new Error('Could not load enrollments');
  const enrollments = (data ?? []) as unknown as Enrollment[];
  const now = Date.now();
  const product = productModulesEnabled();
  return <main id="main" tabIndex={-1}>
    <section className="learner-hero"><div className="container learner-hero-inner">
      <div><span className="eyebrow">مساحة المتدرب</span><h1>دوراتي</h1><p>كل دوراتك وجلساتك وواجباتك وشهاداتك في مكان واحد.</p></div>
      <form action={signOut}><button className="button secondary">تسجيل الخروج</button></form>
    </div></section>
    <div className="container section learner-body">
      {product && <nav className="learner-shortcuts" aria-label="اختصارات المتدرب">
        <Link href="/my-courses/certificates"><strong>شهاداتي</strong><span>اعرض شهاداتك واطبعها</span></Link>
        <Link href="/help"><strong>المساعدة</strong><span>تذاكر الدعم والمتابعة</span></Link>
        <Link href="/courses"><strong>دورات جديدة</strong><span>تصفح الدورات المتاحة</span></Link>
      </nav>}
      {enrollments.length ? <div className="learner-grid">{enrollments.map((item) => {
        const status = STATUS[item.status] ?? { label: 'قيد المراجعة', tone: 'neutral' };
        const now_phase = phase(item, now);
        const open = ['active', 'completed'].includes(item.status);
        return <article className="learner-card" key={item.id}>
          <div className="learner-card-head"><h2>{item.course_title}</h2><span className={`badge ${status.tone}`}>{now_phase ?? status.label}</span></div>
          <p className="learner-dates">من <time dateTime={item.starts_at}>{formatMakkahDate(item.starts_at, true)}</time> إلى <time dateTime={item.ends_at}>{formatMakkahDate(item.ends_at)}</time></p>
          {open && <div className="learner-actions">
            {product && <Link className="button" href={`/my-courses/${item.offering_id}/learn`}>المحتوى والواجبات</Link>}
            <Link className={product ? 'button secondary' : 'button'} href={`/my-courses/${item.offering_id}`}>تفاصيل الدورة والجلسات</Link>
          </div>}
        </article>;
      })}</div> : <div className="empty"><h2>لا توجد دورات مسجلة بعد</h2><p>ستظهر دوراتك هنا بعد تأكيد تسجيلك.</p><Link className="button" href="/courses">استعرض الدورات</Link></div>}
    </div>
  </main>;
}
