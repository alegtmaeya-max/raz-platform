import type { Metadata } from 'next';
import Link from 'next/link';
import { CourseList } from '@/components/course-list';
import { getCourses } from '@/lib/catalog';
import { loadCourseExtras } from '@/lib/course-extras';
import { loadOrganization } from '@/lib/organization';
import { shareMetadata, siteDescription } from '@/lib/seo';
export const dynamic = 'force-dynamic';

const STEPS = [
  { title: 'اختر دورة وموعدًا', text: 'تعرّف على ما ستتعلمه والمدرب والمواعيد.' },
  { title: 'أنشئ حسابك وأكّد التسجيل', text: 'بريدك الإلكتروني وكلمة مرور فقط.' },
  { title: 'احضر وأنجز واحصل على شهادتك', text: 'تتابع كل شيء من صفحة «دوراتي».' },
];

export async function generateMetadata(): Promise<Metadata> {
  const { name } = await loadOrganization();
  return shareMetadata({ title: name, description: siteDescription(name), path: '/', siteName: name });
}

export default async function Home() {
  const result = await getCourses();
  const extras = await loadCourseExtras(result.courses.map(course => course.id));
  return <main id="main" tabIndex={-1}>
    <section className="hero"><div className="container hero-grid">
      <div>
        <span className="badge on-dark">دورات عملية بشهادة إتمام من المركز</span>
        <h1>طوّر مهارتك في عملك<br />بخطوات واضحة.</h1>
        <p className="lead">اختر الدورة، سجّل في دقائق، وتابع حضورك وواجباتك وشهادتك من مكان واحد.</p>
        <form className="hero-search" action="/courses" method="get" role="search" aria-label="البحث عن دورة">
          <label htmlFor="home-search" className="visually-hidden">ابحث عن دورة</label>
          <input id="home-search" name="q" type="search" maxLength={160} placeholder="ابحث عن دورة… مثال: إدارة المشاريع" />
          <button className="button" type="submit">ابحث</button>
        </form>
        <div className="hero-links"><Link href="/courses">تصفح كل الدورات</Link><Link href="/my-courses">لدي تسجيل سابق</Link></div>
      </div>
      <aside className="journey" id="how" aria-labelledby="journey-heading">
        <h2 className="eyebrow" id="journey-heading">التسجيل في ثلاث خطوات</h2>
        <ol>{STEPS.map((step, i) => <li key={step.title}><span aria-hidden="true">{new Intl.NumberFormat('ar-SA-u-nu-latn').format(i + 1)}</span><div><h3>{step.title}</h3><p>{step.text}</p></div></li>)}</ol>
      </aside>
    </div></section>
    <section className="container section" aria-labelledby="courses-heading">
      <div className="section-heading"><div><h2 id="courses-heading">الدورات المتاحة</h2><p>اختر دورة لتعرف تفاصيلها ومواعيدها وتسجّل فيها.</p></div><Link href="/courses">عرض كل الدورات ←</Link></div>
      <CourseList result={result} extras={extras} />
    </section>
    <section className="container" aria-label="روابط مساعدة" style={{ paddingBlockEnd: 'var(--space-4)' }}>
      <div className="help-grid">
        <div className="help-card"><strong>سجّلت من قبل؟</strong><p>ادخل إلى «دوراتي» لمتابعة جلساتك وواجباتك.</p><Link href="/my-courses">الذهاب إلى دوراتي ←</Link></div>
        <div className="help-card"><strong>لديك شهادة من راز؟</strong><p>تحقق من صحتها برمز التحقق المطبوع عليها.</p><Link href="/verify">التحقق من شهادة ←</Link></div>
        <div className="help-card"><strong>تحتاج مساعدة؟</strong><p>فريق المركز يرد على استفسارك من صفحة المساعدة.</p><Link href="/help">تواصل معنا ←</Link></div>
      </div>
    </section>
  </main>;
}
