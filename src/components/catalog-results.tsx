import Link from 'next/link';
import { supabaseConfig } from '@/lib/config';
import { browseHref, hasActiveFilters, type BrowseQuery, type BrowseResult } from '@/lib/catalog-browse';
import type { CourseExtras } from '@/lib/course-extras';
import type { MyInterests } from '@/lib/learner/interest';
import { formatNumber } from '@/lib/format/plural';
import { CourseCard } from './course-list';
import { InterestForm } from './interest-form';
import styles from './catalog.module.css';

/** The catalog page body: dated courses (sorted and filtered), then «coming soon» courses on the last page. */
export function CatalogResults({ result, query, extras, interests, notice }: {
  result: BrowseResult; query: BrowseQuery; extras: Record<string, CourseExtras>; interests: MyInterests; notice?: string;
}) {
  const supabaseUrl = supabaseConfig()?.url ?? null;
  const retry = browseHref(query);
  // A full navigation makes retry fetch new server data, even on the same route.
  if (result.state === 'unconfigured') return <div className="empty" role="status"><h2>الدورات غير متاحة للعرض حاليًا</h2><p>خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.</p><a className="button secondary" href={retry}>إعادة المحاولة</a></div>;
  if (result.state === 'error') return <div className="empty" role="status"><h2>تعذر تحميل الدورات</h2><p>لم نتمكن من جلب الدورات الآن. يرجى المحاولة مرة أخرى بعد قليل.</p><a className="button secondary" href={retry}>إعادة المحاولة</a></div>;
  const lastPage = !result.has_more;
  const showSoon = lastPage && result.soon.length > 0;
  const filtered = hasActiveFilters(query);
  if (!result.courses.length && !showSoon) {
    if (query.page > 1) return <div className="empty" role="status"><h2>لا توجد دورات أخرى في هذه الصفحة</h2><p>قد تكون قائمة الدورات تغيرت. يمكنك العودة إلى بداية النتائج مع الاحتفاظ ببحثك.</p><Link className="button secondary" href={browseHref(query, { page: 1 })}>بداية النتائج</Link></div>;
    if (filtered) return <div className="empty" role="status"><h2>لا توجد دورات تطابق بحثك</h2><p>جرّب كلمات أخرى أو غيّر عوامل التصفية.</p><Link className="button secondary" href="/courses">عرض جميع الدورات</Link></div>;
    return <div className="empty"><span className="eyebrow">الدورات القادمة</span><h2>نجهز فرصتك القادمة للتعلم</h2><p>ستظهر هنا الدورات بعد اعتمادها وإعلان تفاصيلها.</p></div>;
  }
  return <>
    {result.courses.length > 0 && <p className={styles.resultCount} role="status">{formatNumber(result.total)} {result.total === 1 ? 'دورة بموعد قادم' : 'دورات بمواعيد قادمة'}{filtered ? ' تطابق اختيارك' : ''}{query.page > 1 || result.has_more ? `، الصفحة ${formatNumber(query.page)}` : ''}.</p>}
    {result.courses.length > 0 && <div className="course-grid">{result.courses.map((course) => <CourseCard key={course.id} course={course} extras={extras[course.id]} supabaseUrl={supabaseUrl} />)}</div>}
    {(query.page > 1 || result.has_more) && <nav className={styles.pagination} aria-label="صفحات الدورات">
      {query.page > 1 && <Link className="button secondary" rel="prev" href={browseHref(query, { page: query.page - 1 })}>الصفحة السابقة</Link>}
      {result.has_more && <Link className="button" rel="next" href={browseHref(query, { page: query.page + 1 })}>الدورات التالية</Link>}
    </nav>}
    {showSoon && <section className={styles.soon} aria-labelledby="soon-heading">
      <h2 id="soon-heading">قريبًا</h2>
      <p>دورات لم يُعلن موعدها بعد. اطلب أن نبلغك عند فتح موعد.</p>
      <div className="course-grid">{result.soon.map((course) => <CourseCard key={course.id} course={course} extras={extras[course.id]} supabaseUrl={supabaseUrl}>
        <InterestForm compact courseId={course.id} slug={course.slug} returnTo="/courses" signedIn={interests.signedIn}
          interested={interests.items.some((item) => item.course_id === course.id)} notice={notice} />
      </CourseCard>)}</div>
    </section>}
  </>;
}
