import { getCourses } from '@/lib/catalog';
import { loadCourseExtras } from '@/lib/course-extras';
import { CourseList } from '@/components/course-list';
import { CourseFilters } from '@/components/catalog-filters';
import { readCatalogPageQuery } from '@/lib/catalog-pages';
export const metadata = { title: 'الدورات' };
export const dynamic = 'force-dynamic';
export default async function Courses({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = readCatalogPageQuery(await searchParams);
  const result = await getCourses(query);
  const extras = await loadCourseExtras(result.courses.map(course => course.id));
  return <main id="main" tabIndex={-1} className="container section">
    <div className="page-heading"><span className="eyebrow">تعلم يناسب عملك</span><h1>الدورات التدريبية</h1><p>ابحث واختر الدورة المناسبة، ثم سجّل في الموعد الذي يناسبك.</p></div>
    {result.state === 'ready' && <CourseFilters query={query} categories={result.categories} selectedCategory={result.selected_category} hasMore={result.categories_has_more} nextCursor={result.categories_next_cursor} />}
    <CourseList result={result} query={query} extras={extras} />
  </main>;
}
