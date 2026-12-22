import { getCatalogBrowse } from '@/lib/catalog';
import { loadCourseExtras } from '@/lib/course-extras';
import { readMyInterests } from '@/lib/learner/interest';
import { CatalogResults } from '@/components/catalog-results';
import { CourseFilters } from '@/components/catalog-filters';
import { readBrowseQuery } from '@/lib/catalog-browse';
import { loadOrganization } from '@/lib/organization';
import { shareMetadata } from '@/lib/seo';
// Filters and pages of the catalog share one canonical address.
export async function generateMetadata() {
  const { name } = await loadOrganization();
  return { title: 'الدورات', ...shareMetadata({ title: 'الدورات', description: `تصفّح دورات ${name} ومواعيدها وسجّل في ما يناسبك.`, path: '/courses', siteName: name }) };
}
export const dynamic = 'force-dynamic';
export default async function Courses({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = readBrowseQuery(params);
  const result = await getCatalogBrowse(query);
  const [extras, interests] = await Promise.all([
    loadCourseExtras([...result.courses, ...result.soon].map(course => course.id)),
    result.soon.length ? readMyInterests() : Promise.resolve({ signedIn: false, items: [] }),
  ]);
  const notice = typeof params.interest === 'string' ? params.interest : undefined;
  return <main id="main" tabIndex={-1} className="container section">
    <div className="page-heading"><span className="eyebrow">تعلم يناسب عملك</span><h1>الدورات التدريبية</h1><p>ابحث واختر الدورة المناسبة، ثم سجّل في الموعد الذي يناسبك.</p></div>
    {result.state === 'ready' && <CourseFilters query={query} categories={result.categories} selectedCategory={result.selected_category} hasMore={result.categories_has_more} nextCursor={result.categories_next_cursor} />}
    <CatalogResults result={result} query={query} extras={extras} interests={interests} notice={notice} />
  </main>;
}
