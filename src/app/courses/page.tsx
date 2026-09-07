import { getCourses } from '@/lib/catalog';
import { CourseList } from '@/components/course-list';
export const metadata = { title: 'الدورات' };
export const dynamic = 'force-dynamic';
export default async function Courses() {
  return <main id="main" className="container section"><div className="page-heading"><span className="eyebrow">تعلم يناسب عملك</span><h1>الدورات التدريبية</h1><p>تعرّف على المخرجات والمواعيد قبل اختيار دورتك.</p></div><CourseList result={await getCourses()} /></main>;
}
