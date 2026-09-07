import { getCourses } from '@/lib/catalog';
import { CourseList } from '@/components/course-list';
import { CourseFilters } from '@/components/catalog-filters';
import { catalogCategories, readCatalogFilters } from '@/lib/catalog-data';
export const metadata = { title: 'الدورات' };
export const dynamic = 'force-dynamic';
export default async function Courses({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [result, params] = await Promise.all([getCourses(), searchParams]);
  const filters = readCatalogFilters(params);
  return <main id="main" className="container section">
    <div className="page-heading"><span className="eyebrow">تعلم يناسب عملك</span><h1>الدورات التدريبية</h1><p>تعرّف على المخرجات والمواعيد قبل اختيار دورتك.</p></div>
    {result.state === 'ready' && result.courses.length > 0 && <CourseFilters filters={filters} categories={catalogCategories(result.courses)} />}
    <CourseList result={result} filters={filters} />
  </main>;
}
