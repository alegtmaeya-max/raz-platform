import Link from 'next/link';
import { filterCourses, type CatalogFilters, type CoursesResult } from '@/lib/catalog-data';
import styles from './catalog.module.css';

export function CourseList({ result, filters }: { result: CoursesResult; filters?: CatalogFilters }) {
  // A full navigation makes retry fetch new server data, even on the same route.
  if (result.state === 'unconfigured') return <div className="empty" role="status"><h2>الدورات غير متاحة للعرض حاليًا</h2><p>خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.</p><a className="button secondary" href="/courses">إعادة المحاولة</a></div>;
  if (result.state === 'error') return <div className="empty" role="status"><h2>تعذر تحميل الدورات</h2><p>لم نتمكن من جلب الدورات الآن. يرجى المحاولة مرة أخرى بعد قليل.</p><a className="button secondary" href="/courses">إعادة المحاولة</a></div>;
  if (!result.courses.length) return <div className="empty"><span className="eyebrow">الدورات القادمة</span><h2>نجهز فرصتك القادمة للتعلم</h2><p>ستظهر هنا الدورات بعد اعتمادها وإعلان تفاصيلها.</p></div>;
  const courses = filters ? filterCourses(result.courses, filters) : result.courses;
  if (!courses.length) return <div className="empty" role="status"><h2>لا توجد دورات تطابق بحثك</h2><p>جرّب كلمات أخرى أو اختر تصنيفًا مختلفًا.</p><Link className="button secondary" href="/courses">عرض جميع الدورات</Link></div>;
  return <>{filters && <p className={styles.resultCount} role="status">الدورات المطابقة: {new Intl.NumberFormat('ar-SA').format(courses.length)}</p>}
    <div className="course-grid">{courses.map((course, i) => <article className="course-card" key={course.id}>
      <div className="card-top"><span>{course.category?.name ?? 'راز / تعلم وتطبيق'}</span><b aria-hidden="true">{String(i + 1).padStart(2, '0')}</b></div>
      <div className="card-body"><h2><Link href={`/courses/${encodeURIComponent(course.slug)}`}>{course.title}</Link></h2><p>{course.summary}</p><Link className="button secondary" href={`/courses/${encodeURIComponent(course.slug)}`}>تفاصيل الدورة</Link></div>
    </article>)}</div>
  </>;
}
