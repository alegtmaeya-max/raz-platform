import type { Metadata } from 'next';
import { formatRange } from '@/lib/format/range';
import { count, formatNumber } from '@/lib/format/plural';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { readTrainingCourseWorkspace } from '@/lib/training/server';
import { coursePublicationChecks, publicationSummary } from '@/lib/training/publication';
import { PublicationPanel } from '@/components/training/publication-panel';
import { CourseForm, PublishCourseForm, TransitionForm } from '@/components/training/entity-forms';
import { CoverPanel } from '@/components/training/cover-panel';
import { FaqPanel } from '@/components/training/faq-panel';
import { courseAdvice } from '@/lib/training/publication';
import { supabaseConfig } from '@/lib/config';
import { readInterestCount } from '@/lib/learner/interest-count';
import { InlineCategory } from '@/components/training/editor-inline-forms';
import { EditorTabs } from '@/components/training/editor-tabs';
import { courseJourney } from '@/lib/training/journey';
import { CourseJourney } from '@/components/training/journey';
import { requireStaff } from '@/lib/access/server';
import { hasPermission } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { ReportLink } from '@/components/enrollments/report-link';
import { RemovalButton } from '@/components/ui/removal-dialog';
import { EmptyTraining, ReadinessList, StatusBadge, TrainingHeading, makkahDate, trainingMoney } from '@/components/training/display';

type TrainingCourseDetailProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
};

const readTrainingCourseRoute = cache(async (id: string) => {
  const data = await readTrainingCourseWorkspace(id);
  return { data, course: data?.course ?? null };
});

export async function generateMetadata({ params }: Pick<TrainingCourseDetailProps, 'params'>): Promise<Metadata> {
  const { id } = await params;
  const { course } = await readTrainingCourseRoute(id);
  return { title: course ? `إدارة ${course.title}` : 'إدارة الدورة' };
}

export default async function TrainingCourseDetail({ params, searchParams }: TrainingCourseDetailProps) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { data, course } = await readTrainingCourseRoute(id);
  if (!data || !course) notFound();
  const { context, db } = await requireStaff('training.manage');
  const interest = await readInterestCount(db, course.id);
  const showReport = productModulesEnabled() && hasPermission(context, 'registrations.manage');
  const offerings = data.offerings.filter((item) => item.course_id === course.id).sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  const category = data.categories.find((item) => item.id === course.category_id);
  const publicationChecks = coursePublicationChecks(course, data.categories);
  const hasEditableOfferings = offerings.some((offering) => offering.status !== 'archived');
  const readiness = publicationSummary(publicationChecks);
  const unpublished = offerings.filter((offering) => offering.status === 'draft' || offering.status === 'closed');
  const publishHref = unpublished.length === 1 ? `/admin/training/offerings/${unpublished[0].id}#training-publication` : `/admin/training/courses/${course.id}?tab=offerings`;
  const info = <section className="panel training-editor-card"><div className="training-section-heading"><div><h2>معلومات الدورة</h2><p className="hint">تُستخدم هذه المعلومات في جميع دفعات الدورة.</p></div></div><InlineCategory /><CourseForm key={course.id} item={course} categories={data.categories} /></section>;
  const batches = <section className="panel training-editor-card"><div className="training-section-heading"><div><h2>مواعيد تنفيذ الدورة</h2><p className="hint">الدفعة هي تنفيذ للدورة بموعد ومدرب وسعر محدد. يمكنك تكرار الدورة في أكثر من دفعة.</p></div></div>
    {offerings.length ? <div className="training-course-rows">{offerings.map((offering) => { const sessionCount = data.sessions.filter((session) => session.offering_id === offering.id && session.active).length; const trainerCount = data.assignments.filter((assignment) => assignment.offering_id === offering.id && assignment.active).length; return <article className="training-batch-row" key={offering.id}><div className="training-section-heading"><h3><Link href={`/admin/training/offerings/${offering.id}`} aria-label={`إدارة الدفعة بتاريخ ${formatRange(offering.starts_at, offering.ends_at)}`}>{formatRange(offering.starts_at, offering.ends_at)}</Link></h3><StatusBadge status={offering.status} /></div><div className="training-row-meta"><span>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}</span><span>{trainingMoney(offering.price_halalas)}</span><span>{offering.occupied_seats.toLocaleString('ar-SA-u-nu-latn')} / {count(offering.capacity, 'seat')}</span></div><div className="training-card-footer"><span className="hint">{count(sessionCount, 'session')}، {count(trainerCount, 'trainer')}</span><div className="training-publication-links">{(offering.status === 'draft' || offering.status === 'closed') && <Link className="button" href={`/admin/training/offerings/${offering.id}#training-publication`} aria-label={`${offering.status === 'closed' ? 'إعادة فتح التسجيل' : 'نشر الدفعة'} بتاريخ ${makkahDate(offering.starts_at)}`}>{offering.status === 'closed' ? 'إعادة فتح التسجيل' : 'نشر الدفعة'}</Link>}<Link className="button secondary" href={`/admin/training/offerings/${offering.id}`} aria-label={`إدارة الدفعة بتاريخ ${makkahDate(offering.starts_at)}`}>إدارة الدفعة <span aria-hidden="true">←</span></Link></div></div></article>; })}</div> : <EmptyTraining title="أضف أول موعد لتنفيذ دورتك" description="حدّد الموعد والسعر والمقاعد، ثم ستنتقل إلى تجهيز الجلسات والمدربين." {...(course.status === 'archived' ? {} : { href: `/admin/training/courses/${course.id}/offerings/new`, linkLabel: 'تحديد موعد التنفيذ', primary: true })} />}
    {course.status === 'archived'
      ? <p className="notice">الدورة مؤرشفة؛ استعدها كمسودة قبل إضافة دفعة جديدة.</p>
      : offerings.length > 0 && <div className="training-section-actions"><Link className="button" href={`/admin/training/courses/${course.id}/offerings/new`}><span aria-hidden="true">＋ </span>إضافة دفعة جديدة</Link></div>}
  </section>;
  const publish = <div className="training-review-grid"><section className="panel training-editor-card training-preview"><span className="eyebrow">معاينة البيانات المحفوظة</span><h2>{course.title}</h2><p className="training-preserve">{course.summary}</p>{course.outcomes.length > 0 && <><h3>مخرجات التعلّم</h3><ul>{course.outcomes.map((outcome, index) => <li key={`${index}:${outcome}`}>{outcome}</li>)}</ul></>}{course.audience && <><h3>الفئة المستهدفة</h3><p className="training-preserve">{course.audience}</p></>}{course.prerequisites && <><h3>متطلبات الالتحاق</h3><p className="training-preserve">{course.prerequisites}</p></>}</section><section className="panel training-editor-card"><ReadinessList checks={publicationChecks.map((check) => ({ text: check.label, ready: check.ready, href: check.href }))} />{courseAdvice(course).map((line) => <p key={line} className="notice" role="note">{line}</p>)}<p className="training-context-note">من داخل الدفعة يمكنك نشر الدورة وموعدها معًا بعد تجهيز الجلسات والمدرب.</p><Link className="button secondary" href={`/admin/training/courses/${course.id}?tab=offerings`}>الانتقال إلى الدفعات</Link><details className="training-edit"><summary>إدارة الحالة والأرشفة</summary>{course.status !== 'archived' && hasEditableOfferings ? <><p className="notice">أرشف جميع دفعات الدورة أولًا قبل أرشفة الدورة.</p><Link className="button secondary" href={`/admin/training/courses/${course.id}?tab=offerings`}>مراجعة الدفعات</Link></> : <TransitionForm key={`transition:${course.id}`} entity="course" item={course} hidePublish />}</details></section></div>;
  return <><TrainingHeading title={course.title} description="محتوى الدورة مرة واحدة، ثم مواعيد تنفيذ متعددة لها." back={{ href: '/admin/training/courses', label: 'الدورات' }} />
    <div className="ui-card-actions"><RemovalButton entity="course" id={course.id} afterHref="/admin/training/courses" /></div>
    <CourseJourney steps={courseJourney({ course, categories: data.categories, offerings, sessions: data.sessions, assignments: data.assignments })} />
    {course.status === 'draft' && <PublicationPanel title="نشر الدورة" description={unpublished.length ? 'يمكن نشر الدورة مع دفعتها في خطوة واحدة. ويمكنك نشر صفحة الدورة وحدها دون نشر مواعيد التنفيذ.' : 'صفحة الدورة ما زالت مسودة. انشرها بعد استكمال بياناتها، ثم انشر كل دفعة من صفحتها.'} checks={publicationChecks}><div className="training-publication-course-options">{unpublished.length > 0 && <Link className="button" href={publishHref}>{unpublished.length === 1 ? 'متابعة نشر الدورة والدفعة' : 'اختيار دفعة للنشر'}</Link>}<PublishCourseForm course={course} disabled={!readiness.ready} /></div></PublicationPanel>}
    {course.status === 'published' && <div className="training-publication-status"><p>{unpublished.length ? 'صفحة الدورة منشورة. لديك دفعات لم تُنشر أو تسجيلها مغلق؛ انشر الدفعة لإظهار موعدها للمتدربين.' : 'صفحة الدورة منشورة ومتاحة للمتدربين.'}</p><div className="training-publication-links">{unpublished.length > 0 && <Link className="button" href={publishHref}>{unpublished.length === 1 ? unpublished[0].status === 'closed' ? 'إعادة فتح التسجيل' : 'نشر الدفعة' : 'عرض الدفعات للنشر'}</Link>}<Link className="button ghost compact" href={`/courses/${course.slug}`}>عرض صفحة الدورة</Link></div></div>}
    {course.status === 'archived' && <div id="training-publication" className="training-publication-status"><p>صفحة الدورة مؤرشفة. استعدها كمسودة لتتمكن من نشرها أو نشر دفعاتها.</p><TransitionForm entity="course" item={course} hidePublish /></div>}
    <div className="training-context-bar"><div><StatusBadge status={course.status} /><span>{category?.name ?? 'دون تصنيف'}</span></div><div><span>{count(offerings.length, 'offering')}</span><span>بيانات النشر {readiness.complete.toLocaleString('ar-SA-u-nu-latn')} / {publicationChecks.length.toLocaleString('ar-SA-u-nu-latn')}</span>{course.status === 'published' && <Link className="button ghost compact" href={`/courses/${course.slug}`}>عرض الصفحة العامة ↗</Link>}</div></div>
    <EditorTabs initialTab={query.tab ?? 'offerings'} label="إدارة الدورة" tabs={[{ id: 'info', label: 'معلومات الدورة', content: <>{info}<CoverPanel courseId={course.id} version={course.version} title={course.title} coverPath={course.cover_path ?? null} categorySlug={category?.slug ?? null} supabaseUrl={supabaseConfig()?.url ?? null} /><FaqPanel courseId={course.id} version={course.version} items={course.faq ?? []} />{interest !== null && <p className="hint">{interest === 0 ? 'لم يطلب أحد إبلاغه بموعد جديد لهذه الدورة.' : `عدد من طلبوا إبلاغهم عند فتح موعد جديد لهذه الدورة: ${formatNumber(interest)} (مؤشر طلب).`}</p>}</> }, { id: 'offerings', label: 'الدفعات', count: offerings.length, content: batches }, { id: 'publish', label: 'معاينة الدورة', content: publish }, ...(showReport ? [{ id: 'enrollment-report', label: 'تقرير الدورة', content: <ReportLink href={`/admin/enrollments/courses/${id}`} title="تقرير الدورة" description="تجميع كل دفعات الدورة: عدد الدفعات والمسجلون ومتوسط الإشغال ونسبة الإتمام والشهادات ومتوسط تقييم التجربة، مع جدول مختصر لكل دفعة." label="فتح تقرير الدورة" /> }] : [])]} />
  </>;
}
