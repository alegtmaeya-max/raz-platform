import Link from 'next/link';
import { CourseList } from '@/components/course-list';
import { getCourses } from '@/lib/catalog';
export const dynamic = 'force-dynamic';
export default async function Home() {
  const result = await getCourses();
  return <main id="main" tabIndex={-1}><section className="hero"><div className="container hero-grid">
    <div><span className="eyebrow">دورات عملية. خطوات واضحة.</span><h1>تعلّم اليوم.<br /><em>طبّق غدًا.</em></h1><p className="lead">اختر المهارة التي تحتاجها في عملك. من اختيار الدورة إلى إتمامها، كل خطوة واضحة.</p><div className="actions"><Link className="button" href="/courses">اكتشف الدورات</Link><Link className="button secondary" href="/access">لدي تسجيل سابق</Link></div></div>
    <aside className="journey"><span className="eyebrow">رحلتك مع راز</span><h2>مهارة جديدة.<br />أثر في عملك.</h2><ol><li><span>01</span><div><h3>اختر</h3><p>راجع مخرجات الدورة ومواعيدها.</p></div></li><li><span>02</span><div><h3>تعلّم</h3><p>شارك وطبّق ما تتعلمه.</p></div></li><li><span>03</span><div><h3>أنجز</h3><p>أكمل المتطلبات وتابع تقدمك.</p></div></li></ol></aside>
  </div></section><section className="container section"><div className="section-heading"><div><span className="eyebrow">فرص التعلم</span><h2>خطوتك القادمة تبدأ هنا</h2></div><Link href="/courses">جميع الدورات</Link></div><CourseList result={result} /></section></main>;
}
