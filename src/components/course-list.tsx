import type { ReactNode } from 'react';
import Link from 'next/link';
import { formatHalalas, formatMakkahDate, type Course } from '@/lib/catalog-data';
import { catalogPageHref, type CatalogPageQuery, type CatalogPageResult } from '@/lib/catalog-pages';
import { supabaseConfig } from '@/lib/config';
import type { CourseExtras } from '@/lib/course-extras';
import { CourseCover, CourseFacts } from './course-cover';
import styles from './catalog.module.css';

/** One catalog card. `children` replaces the registration button, for a course that has no date yet. */
export function CourseCard({ course, extras, supabaseUrl, children }: { course: Course; extras?: CourseExtras; supabaseUrl: string | null; children?: ReactNode }) {
  return <article className="course-card">
      <div className="card-top has-cover"><CourseCover title={course.title} extras={extras} categorySlug={course.category?.slug} supabaseUrl={supabaseUrl} /><span className="badge">{course.category?.name ?? 'مركز راز'}</span></div>
      <div className="card-body"><h2><Link href={`/courses/${encodeURIComponent(course.slug)}`}>{course.title}</Link></h2><p>{course.summary}</p><CourseFacts extras={extras} />{course.next_offering ? <p className="course-next"><span>أقرب موعد: <strong>{formatMakkahDate(course.next_offering.starts_at)}</strong></span><span>{course.next_offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}، <strong>{course.next_offering.price_halalas === 0 ? 'مجانية' : formatHalalas(course.next_offering.price_halalas)}</strong></span></p> : <p className="course-next"><span>لا يوجد موعد قادم حاليًا.</span></p>}{children ?? <Link className="button" href={`/courses/${encodeURIComponent(course.slug)}`} aria-label={`التفاصيل والتسجيل: ${course.title}`}>التفاصيل والتسجيل</Link>}</div>
    </article>;
}

export function CourseList({ result, query, extras = {} }: { result: CatalogPageResult; query?: CatalogPageQuery; extras?: Record<string, CourseExtras> }) {
  const supabaseUrl = supabaseConfig()?.url ?? null;
  const retryUrl = query ? catalogPageHref(query) : '/courses';
  // A full navigation makes retry fetch new server data, even on the same route.
  if (result.state === 'unconfigured') return <div className="empty" role="status"><h2>الدورات غير متاحة للعرض حاليًا</h2><p>خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.</p><a className="button secondary" href={retryUrl}>إعادة المحاولة</a></div>;
  if (result.state === 'error') return <div className="empty" role="status"><h2>تعذر تحميل الدورات</h2><p>لم نتمكن من جلب الدورات الآن. يرجى المحاولة مرة أخرى بعد قليل.</p><a className="button secondary" href={retryUrl}>إعادة المحاولة</a></div>;
  if (!result.courses.length && query?.cursor) return <div className="empty" role="status"><h2>لا توجد دورات أخرى في هذه الصفحة</h2><p>قد تكون قائمة الدورات تغيرت. يمكنك العودة إلى بداية النتائج مع الاحتفاظ ببحثك.</p><Link className="button secondary" href={catalogPageHref(query, { cursor: null })}>بداية نتائج الدورات</Link></div>;
  if (!result.courses.length && (query?.q || query?.category)) return <div className="empty" role="status"><h2>لا توجد دورات تطابق بحثك</h2><p>جرّب كلمات أخرى أو اختر تصنيفًا مختلفًا.</p><Link className="button secondary" href="/courses">عرض جميع الدورات</Link></div>;
  if (!result.courses.length) return <div className="empty"><span className="eyebrow">الدورات القادمة</span><h2>نجهز فرصتك القادمة للتعلم</h2><p>ستظهر هنا الدورات بعد اعتمادها وإعلان تفاصيلها.</p></div>;
  return <>{query && <p className={styles.resultCount} role="status">الدورات في هذه الصفحة: {new Intl.NumberFormat('ar-SA-u-nu-latn').format(result.courses.length)}{result.has_more ? '، وتتوفر دورات أخرى في الصفحة التالية.' : ''}</p>}
    <div className="course-grid">{result.courses.map(course => <CourseCard key={course.id} course={course} extras={extras[course.id]} supabaseUrl={supabaseUrl} />)}</div>
    {query && (query.cursor || result.has_more) && <nav className={styles.pagination} aria-label="صفحات الدورات">
      {query.cursor && <Link className="button secondary" href={catalogPageHref(query, { cursor: null })}>بداية نتائج الدورات</Link>}
      {result.has_more && result.next_cursor && <Link className="button" rel="next" href={catalogPageHref(query, { cursor: result.next_cursor })}>الدورات التالية</Link>}
    </nav>}
    {!query && result.has_more && <div className={styles.pagination}><Link className="button secondary" href="/courses">استعرض جميع الدورات</Link></div>}
  </>;
}
