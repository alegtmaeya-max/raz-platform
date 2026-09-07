import Link from 'next/link';
import { notFound } from 'next/navigation';
import { readTrainingWorkspace } from '@/lib/training/server';
import { CourseForm, OfferingForm, TransitionForm } from '@/components/training/entity-forms';
import { EmptyTraining, StatusBadge, TrainingHeading, makkahDate, trainingMoney } from '@/components/training/display';

export default async function TrainingCourseDetail({ params }: { params: Promise<{ id: string }> }) {
  const [data, { id }] = await Promise.all([readTrainingWorkspace(), params]);
  const course = data.courses.find((item) => item.id === id);
  if (!course) notFound();
  const offerings = data.offerings.filter((item) => item.course_id === course.id).sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  const category = data.categories.find((item) => item.id === course.category_id);
  const publicationChecks = [{ text: 'تصنيف مفعّل', ready: Boolean(category?.active) }, { text: 'مخرج تعلّم واحد على الأقل', ready: course.outcomes.some((outcome) => outcome.trim()) }, { text: 'فئة مستهدفة واضحة', ready: Boolean(course.audience.trim()) }];
  return <><TrainingHeading title={course.title} description="عدّل محتوى الدورة، وأضف دفعاتها، وراجع جاهزيتها للنشر." back={{ href: '/admin/training/courses', label: 'العودة إلى الدورات' }} />
    <div className="training-detail-bar"><StatusBadge status={course.status} /><span>{category?.name ?? 'دون تصنيف'}</span>{course.status === 'published' && <Link href={`/courses/${course.slug}`}>عرض صفحة الدورة العامة</Link>}</div>
    <nav className="training-anchor-nav" aria-label="أجزاء الدورة"><a href="#course-edit">بيانات الدورة</a><a href="#course-publish">حالة النشر</a><a href="#course-offerings">الدفعات</a><a href="#course-preview">معاينة المحتوى</a></nav>
    <section className="panel training-section" id="course-edit"><h2>بيانات الدورة</h2><CourseForm key={course.version} item={course} categories={data.categories} /></section>
    <section className="panel training-section" id="course-publish"><h2>جاهزية النشر وحالة الدورة</h2><ul className="training-checks">{publicationChecks.map((check) => <li key={check.text} data-ready={check.ready}><span aria-hidden="true">{check.ready ? '✓' : '○'}</span>{check.text}<span className="hint">{check.ready ? 'مكتمل' : 'مطلوب'}</span></li>)}</ul><p className="hint">نشر الدورة يتيح صفحة المحتوى للزوار. تُنشر كل دفعة بشكل مستقل بعد تجهيز جدولها ومدربيها.</p><TransitionForm key={`transition:${course.version}`} entity="course" item={course} /></section>
    <section className="training-section" id="course-offerings"><div className="training-section-heading"><h2>دفعات الدورة</h2><span className="hint">{offerings.length.toLocaleString('ar-SA')} دفعة</span></div>{offerings.length ? <div className="training-list">{offerings.map((offering) => <article className="panel" key={offering.id}><div className="training-section-heading"><h3><Link href={`/admin/training/offerings/${offering.id}`}>دفعة {makkahDate(offering.starts_at)}</Link></h3><StatusBadge status={offering.status} /></div><p>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'} · {trainingMoney(offering.price_halalas)} · {offering.occupied_seats.toLocaleString('ar-SA')} / {offering.capacity.toLocaleString('ar-SA')} مقعد مشغول</p><div className="training-card-footer"><p className="hint">تنتهي {makkahDate(offering.ends_at)} — توقيت مكة</p><Link className="button secondary" href={`/admin/training/offerings/${offering.id}`}>إدارة الدفعة</Link></div></article>)}</div> : <EmptyTraining title="لا توجد دفعات لهذه الدورة" description="أضف أول دفعة وحدّد مواعيدها وسعرها، ثم جهّز الجلسات وأسند المدربين." />}
      <details className="panel training-create training-section" open={!offerings.length}><summary>إضافة دفعة جديدة</summary><OfferingForm courseId={course.id} /></details>
    </section>
    <section className="panel training-section training-preview" id="course-preview"><span className="eyebrow">معاينة محتوى الدورة</span><h2>{course.title}</h2><p className="training-preserve">{course.summary}</p>{course.outcomes.length > 0 && <><h3>مخرجات التعلّم</h3><ul>{course.outcomes.map((outcome, index) => <li key={`${index}:${outcome}`}>{outcome}</li>)}</ul></>}{course.audience && <><h3>الفئة المستهدفة</h3><p className="training-preserve">{course.audience}</p></>}{course.prerequisites && <><h3>متطلبات الالتحاق</h3><p className="training-preserve">{course.prerequisites}</p></>}</section>
  </>;
}
