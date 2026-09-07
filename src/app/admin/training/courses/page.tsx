import Link from 'next/link';
import { readTrainingWorkspace } from '@/lib/training/server';
import { CourseForm } from '@/components/training/entity-forms';
import { EmptyTraining, StatusBadge, TrainingHeading } from '@/components/training/display';

export default async function TrainingCourses({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; category?: string }> }) {
  const [{ courses, categories, offerings }, filters] = await Promise.all([readTrainingWorkspace(), searchParams]);
  const q = (typeof filters.q === 'string' ? filters.q : '').trim().slice(0, 160);
  const status = typeof filters.status === 'string' && ['draft', 'published', 'archived'].includes(filters.status) ? filters.status : '';
  const category = typeof filters.category === 'string' && categories.some((item) => item.id === filters.category) ? filters.category : '';
  const visible = courses.filter((course) => (!q || `${course.title} ${course.summary}`.toLocaleLowerCase('ar').includes(q.toLocaleLowerCase('ar'))) && (!status || course.status === status) && (!category || course.category_id === category));
  return <><TrainingHeading title="الدورات والدفعات" description="تضم الدورة المحتوى التدريبي، ولكل دفعة مواعيدها وسعرها ومقاعدها ومدربوها." />
    <details className="panel training-create" id="new-course" open={!courses.length}><summary>إنشاء دورة جديدة</summary><CourseForm categories={categories} /></details>
    <section className="training-section"><div className="training-section-heading"><h2>الدورات الحالية</h2><span className="hint">{courses.length.toLocaleString('ar-SA')} دورة</span></div>
      <form className="workspace-toolbar training-filters" action="/admin/training/courses"><div><label htmlFor="course-search">عنوان الدورة أو وصفها</label><input id="course-search" name="q" type="search" defaultValue={q} maxLength={160} /></div><div><label htmlFor="course-status">الحالة</label><select id="course-status" name="status" defaultValue={status}><option value="">جميع الحالات</option><option value="draft">مسودة</option><option value="published">منشورة</option><option value="archived">مؤرشفة</option></select></div><div><label htmlFor="course-category">التصنيف</label><select id="course-category" name="category" defaultValue={category}><option value="">جميع التصنيفات</option>{categories.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></div><button className="button secondary">تطبيق</button>{(q || status || category) && <Link href="/admin/training/courses">مسح الفلاتر</Link>}</form>
      {visible.length ? <div className="training-list">{visible.map((course) => <article className="panel" key={course.id}><div className="training-section-heading"><div><span className="eyebrow">{categories.find((item) => item.id === course.category_id)?.name ?? 'دون تصنيف'}</span><h3><Link href={`/admin/training/courses/${course.id}`}>{course.title}</Link></h3></div><StatusBadge status={course.status} /></div><p className="training-summary">{course.summary}</p><div className="training-card-footer"><span className="hint">{offerings.filter((offering) => offering.course_id === course.id).length.toLocaleString('ar-SA')} دفعة</span><Link className="button secondary" href={`/admin/training/courses/${course.id}`}>إدارة الدورة والدفعات</Link></div></article>)}</div> : <EmptyTraining title={courses.length ? 'لا توجد دورات تطابق البحث' : 'ابدأ بأول دورة'} description={courses.length ? 'عدّل البحث أو الفلاتر لعرض دورات أخرى.' : 'أنشئ مسودة الدورة أعلاه، ثم أضف الدفعات والجلسات والمدربين.'} />}
    </section>
  </>;
}
