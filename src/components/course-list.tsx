import Link from 'next/link';
import type { CoursesResult } from '@/lib/catalog-data';
export function CourseList({ result }: { result: CoursesResult }) {
  // A full navigation makes retry fetch new server data, even on the same route.
  if (result.state === 'unconfigured') return <div className="empty" role="status"><h2>الدورات غير متاحة للعرض حاليًا</h2><p>خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.</p><a className="button secondary" href="/courses">إعادة المحاولة</a></div>;
  if (result.state === 'error') return <div className="empty" role="status"><h2>تعذر تحميل الدورات</h2><p>لم نتمكن من جلب الدورات الآن. يرجى المحاولة مرة أخرى بعد قليل.</p><a className="button secondary" href="/courses">إعادة المحاولة</a></div>;
  if (!result.courses.length) return <div className="empty"><span className="eyebrow">الدورات القادمة</span><h2>نجهز فرصتك القادمة للتعلم</h2><p>ستظهر هنا الدورات بعد إعلان مواعيدها وفتح التسجيل.</p></div>;
  return <div className="course-grid">{result.courses.map((course, i) => <article className="course-card" key={course.id}>
    <div className="card-top"><span>راز / تعلم وتطبيق</span><b>{String(i + 1).padStart(2, '0')}</b></div>
    <div className="card-body"><h2><Link href={`/courses/${course.slug}`}>{course.title}</Link></h2><p>{course.summary}</p><Link className="button secondary" href={`/courses/${course.slug}`}>تفاصيل الدورة</Link></div>
  </article>)}</div>;
}
