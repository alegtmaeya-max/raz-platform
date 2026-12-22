import type { Metadata } from 'next';
import { formatRange } from '@/lib/format/range';
import Link from 'next/link';
import { productModulesEnabled } from '@/lib/product/config';
import { notFound, redirect } from 'next/navigation';
import { OFFERING_TAB_LABELS, offeringTabRedirect, resolveOfferingTab } from '@/lib/training/offering-tabs';
import { cache } from 'react';
import { readTrainingOfferingWorkspace } from '@/lib/training/server';
import { courseAdvice, offeringPublicationChecks, publicationSummary } from '@/lib/training/publication';
import { offeringSeatSummary } from '@/lib/training/capacity';
import { PublicationPanel } from '@/components/training/publication-panel';
import { readOfferingMeetingLink } from '@/lib/training/offering-meeting';
import { OfferingForm, SessionForm, TrainerAssignmentForm, UnassignTrainerForm, PublishOfferingForm, TransitionForm } from '@/components/training/entity-forms';
import { EditorTabs } from '@/components/training/editor-tabs';
import { ReadinessList, StatusBadge, TrainingHeading, makkahDate, trainingMoney } from '@/components/training/display';
import { BatchSummary } from '@/components/training/batch-summary';
import { readLearning } from '@/lib/product/server';
import { requireStaff } from '@/lib/access/server';
import { readSessionDescriptions } from '@/lib/training/session-descriptions';
import { SessionDescription } from '@/components/training/session-description';
import { hasPermission } from '@/lib/access/types';
import { ReportLink } from '@/components/enrollments/report-link';
import { RemovalButton, RestoreButton } from '@/components/ui/removal-dialog';
import { AttendancePanel, MaterialsPanel } from '@/components/product/learning-workspace';
import { SessionDeliveries } from '@/components/product/session-deliveries';
import { MeetingLinksPanel } from '@/components/product/meeting-links';
import { Assessments } from '@/components/product/assessments';
import { Activities } from '@/components/product/activities';
import { LearningReport } from '@/components/product/learning-report';
import { RegistrationRoster } from '@/components/product/registration-roster';
import { CertificatesAdmin } from '@/components/product/certificates-admin';
import '@/components/product/product.css';
import { westernDigits } from '@/lib/format/locale';

type TrainingOfferingDetailProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; focus?: string }>;
};

const readTrainingOfferingRoute = cache(async (id: string) => {
  const data = await readTrainingOfferingWorkspace(id);
  if (!data) return { data: null, offering: undefined, course: undefined };
  const offering = data.offerings.find((item) => item.id === id);
  const course = data.courses.find((item) => item.id === offering?.course_id);
  return { data, offering, course };
});

export async function generateMetadata({ params }: Pick<TrainingOfferingDetailProps, 'params'>): Promise<Metadata> {
  const { id } = await params;
  const { course } = await readTrainingOfferingRoute(id);
  return { title: course ? `دفعة ${course.title}` : 'إدارة الدفعة' };
}

export default async function TrainingOfferingDetail({ params, searchParams }: TrainingOfferingDetailProps) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { data, offering, course } = await readTrainingOfferingRoute(id);
  if (!data || !offering || !course) notFound();
  // Links saved before the five-tab layout (?tab=attendance, details, report ...) land on the tab that now holds their content.
  const moved = offeringTabRedirect(id, query);
  if (moved) redirect(moved);
  const sessions = data.sessions.filter((item) => item.offering_id === offering.id).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const activeSessions = sessions.filter((item) => item.active);
  const assignedIds = new Set(data.assignments.filter((assignment) => assignment.offering_id === offering.id && assignment.active).map((assignment) => assignment.trainer_id));
  const conflictingOfferingIds = new Set(data.assignments.filter(assignment => assignment.active && assignedIds.has(assignment.trainer_id) && assignment.offering_id !== offering.id && data.offerings.some(other => other.id === assignment.offering_id && (other.status === 'published' || other.status === 'closed'))).map(assignment => assignment.offering_id));
  const crossTrainerSessions = data.sessions.filter(session => session.active && conflictingOfferingIds.has(session.offering_id));
  const assignmentValidation = { trainers: data.trainers, assignments: data.assignments, offerings: data.offerings, sessions: data.sessions, trainerAccounts: data.trainer_accounts };
  const assignedTrainers = data.trainers.filter((trainer) => assignedIds.has(trainer.id));
  const activeTrainers = assignedTrainers.filter((trainer) => trainer.active);
  const archived = offering.status === 'archived';
  const publicationChecks = offeringPublicationChecks(offering, course, data);
  const readiness = publicationSummary(publicationChecks);
  const canPublish = offering.status === 'draft' || offering.status === 'closed';
  const seatSummary = offeringSeatSummary(offering.capacity, offering.occupied_seats);
  const { context, db } = await requireStaff('training.manage');
  const descriptions = await readSessionDescriptions(db, offering.id);
  const meetingUrl = await readOfferingMeetingLink(db, offering.id);
  const can = (key: Parameters<typeof hasPermission>[1]) => hasPermission(context, key);
  const learning = productModulesEnabled() && can('learning.manage') ? await readLearning(id, 'staff') : null;
  const details = <section className="panel training-editor-card"><div className="training-section-heading"><div><h2>المواعيد والتسجيل</h2><p className="hint">اضبط الموعد والسعر والمقاعد. تبقى جلسات التدريب والمدربون في القسم المجاور.</p></div><span className="training-timezone">توقيت مكة</span></div><OfferingForm key={offering.id} item={offering} courseId={course.id} sessions={sessions} meetingUrl={meetingUrl} /></section>;
  const schedule = <div className="training-schedule-grid"><section className="panel training-editor-card"><div className="training-section-heading"><div><h2>جدول الجلسات</h2><p className="hint">{activeSessions.length.toLocaleString('ar-SA-u-nu-latn')} جلسة قائمة، توقيت مكة</p></div></div>
    {archived && <p className="notice">الجدول محفوظ للقراءة لأن الدفعة مؤرشفة.</p>}
    {sessions.length ? <div className="training-session-list">{sessions.map((session, index) => <article className="training-session-row" key={session.id}><div className="training-session-number" aria-hidden="true">{(index + 1).toLocaleString('ar-SA-u-nu-latn')}</div><div className="training-session-body"><div className="training-section-heading"><h3>{session.title}</h3>{!session.active && <span className="training-status training-status-archived">ملغاة</span>}</div><p>{makkahDate(session.starts_at)}</p><p className="hint">إلى {makkahDate(session.ends_at)}</p>{!archived && <div className="ui-card-actions">{!session.active && <RestoreButton entity="session" id={session.id} version={session.version} size="sm" />}<RemovalButton entity="session" id={session.id} variant="ghost" size="sm" /></div>}{!archived && <details className="training-edit"><summary>تعديل الجلسة</summary><SessionForm item={session} offering={offering} sessions={sessions} crossTrainerSessions={crossTrainerSessions} /></details>}{descriptions[session.id] && <p className="training-preserve">{descriptions[session.id]}</p>}{!archived && <SessionDescription sessionId={session.id} offeringId={offering.id} value={descriptions[session.id] ?? ''} />}</div></article>)}</div> : <div className="training-quiet-empty"><h3>أضف أول جلسة</h3><p>اكتب عنوانها وحدّد موعدها داخل فترة الدفعة.</p></div>}
    {!archived && offering.occupied_seats === 0 && <details className="training-create training-batch-create" open={!sessions.length}><summary><span aria-hidden="true">＋ </span>إضافة جلسة</summary><SessionForm key={`new-session:${offering.id}`} offering={offering} sessions={sessions} crossTrainerSessions={crossTrainerSessions} /></details>}
    {!archived && offering.occupied_seats > 0 && <p className="notice training-section">توجد تسجيلات قائمة؛ تبقى مواعيد الجدول محفوظة للمتدربين. يمكنك تعديل عناوين الجلسات.</p>}
  </section><aside className="panel training-editor-card training-trainer-card"><div className="training-section-heading"><div><h2>مدربو هذه الدفعة</h2><p className="hint">يشمل الإسناد جميع جلسات الدفعة.</p></div></div>{assignedTrainers.length ? <ul className="training-trainer-list">{assignedTrainers.map((trainer) => <li key={trainer.id}><div className="training-trainer-person"><span className="training-avatar" aria-hidden="true">{trainer.display_name.slice(0, 1)}</span><div><strong>{trainer.display_name}</strong><p className="hint">{trainer.specialty || 'مدرب الدفعة'}</p>{!trainer.active && <span className="training-status training-status-archived">غير مفعّل</span>}</div></div>{!archived && <UnassignTrainerForm offering={offering} trainer={trainer} validationData={assignmentValidation} />}</li>)}</ul> : <p className="training-quiet-empty">اختر المدرب الذي سيقدّم هذه الدفعة.</p>}
    {archived ? <p className="hint training-meta">إسنادات المدربين محفوظة للقراءة.</p> : <><div className="training-assignment-form"><TrainerAssignmentForm key={`assign:${offering.id}`} offering={offering} trainers={data.trainers} assignedIds={[...assignedIds]} validationData={assignmentValidation} /></div></>}
    <p className="training-context-note">تظهر تعارضات المواعيد أثناء تعديل الجلسات، ويُعاد فحصها عند الحفظ والنشر.</p>
  </aside></div>;
  const publish = <div className="training-review-grid"><section className="panel training-editor-card training-preview"><span className="eyebrow">معاينة البيانات المحفوظة</span><h2>{course.title}</h2><p className="training-preserve">{course.summary}</p><dl className="training-facts"><div><dt>بداية التدريب</dt><dd>{makkahDate(offering.starts_at)}</dd></div><div><dt>نهاية التدريب</dt><dd>{makkahDate(offering.ends_at)}</dd></div><div><dt>طريقة التدريب</dt><dd>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}{offering.delivery_mode === 'in_person' && offering.location ? ` — ${offering.location}` : ''}</dd></div><div><dt>السعر</dt><dd>{trainingMoney(offering.price_halalas)}</dd></div><div><dt>السعة</dt><dd>{seatSummary.capacity.toLocaleString('ar-SA-u-nu-latn')} مقعد</dd></div><div><dt>المقاعد المشغولة</dt><dd>{seatSummary.occupied.toLocaleString('ar-SA-u-nu-latn')}</dd></div><div><dt>المقاعد المتاحة</dt><dd>{seatSummary.available.toLocaleString('ar-SA-u-nu-latn')}</dd></div><div><dt>إغلاق التسجيل</dt><dd>{makkahDate(offering.registration_closes_at)}</dd></div><div><dt>الحضور المطلوب</dt><dd>{(offering.attendance_threshold_bps / 100).toLocaleString('ar-SA-u-nu-latn')}%</dd></div></dl><h3>المدربون</h3><p>{activeTrainers.map((trainer) => trainer.display_name).join('، ') || 'لم يُسند مدرب مفعّل بعد'}</p><h3>متطلبات الإكمال</h3><p className="training-preserve">{offering.completion_requirements ? westernDigits(offering.completion_requirements) : 'لم تُستكمل بعد.'}</p>{activeSessions.length > 0 && <><h3>الجلسات</h3><ol className="training-preview-sessions">{activeSessions.map((session) => <li key={session.id}><strong>{session.title}</strong><p>{makkahDate(session.starts_at)} إلى {makkahDate(session.ends_at)}</p></li>)}</ol></>}
    {offering.status === 'published' && course.status === 'published' && <div className="actions"><Link className="button secondary" href={`/courses/${course.slug}`}>عرض الدورة في الكتالوج ↗</Link></div>}
    {can('registrations.manage') && productModulesEnabled() && <div className="actions"><Link className="button secondary" href={`/admin/learners?offering=${offering.id}`}>عرض المتدربين</Link></div>}
  </section><section className="panel training-editor-card">{canPublish
    ? <ReadinessList checks={publicationChecks.map((check) => ({ text: check.label, ready: check.ready, href: check.href }))} />
    : <div className="training-readiness"><div className="training-section-heading"><h3>{archived ? 'إدارة الدفعة المؤرشفة' : 'إدارة الدفعة المنشورة'}</h3></div><p className="training-context-note">{archived ? 'الدفعة محفوظة للقراءة. استعدها من إدارة الحالة قبل تجهيزها للنشر.' : 'متطلبات النشر محفوظة عند النشر. إذا أغلقت التسجيل فستظهر متطلبات إعادة الفتح بعد ذلك.'}</p></div>}
    {canPublish && <div className="actions"><a className="button secondary" href="#training-publication">الانتقال إلى زر النشر</a></div>}<details className="training-edit"><summary>إدارة الحالة والأرشفة</summary>{archived && offering.occupied_seats > 0
      ? <p className="notice">لهذه الدفعة تسجيلات محفوظة؛ لا يمكن استعادتها كمسودة. أنشئ دفعة جديدة بدلًا من تغيير السجل التاريخي.</p>
      : archived && course.status === 'archived' ? <><p className="notice">استعد الدورة كمسودة أولًا قبل استعادة هذه الدفعة.</p><Link className="button secondary" href={`/admin/training/courses/${course.id}#training-publication`}>استعادة الدورة</Link></> : <TransitionForm key={`transition:${offering.id}`} entity="offering" item={offering} hidePublish />}</details></section></div>;
  return <><TrainingHeading title={`دفعة ${course.title}`} description={formatRange(offering.starts_at, offering.ends_at)} back={{ href: `/admin/training/courses/${course.id}?tab=offerings`, label: course.title }} />
    <div className="ui-card-actions"><RemovalButton entity="offering" id={offering.id} afterHref={`/admin/training/courses/${course.id}?tab=offerings`} /></div>
    <BatchSummary offeringStatus={offering.status} courseStatus={course.status} startsAt={offering.starts_at} endsAt={offering.ends_at} online={offering.delivery_mode === 'online'}
      priceHalalas={offering.price_halalas} capacity={seatSummary.capacity} occupied={seatSummary.occupied} sessionCount={activeSessions.length} trainerNames={activeTrainers.map((trainer) => trainer.display_name)}
      publication={canPublish ? { ready: readiness.ready, complete: readiness.complete, total: readiness.total, next: readiness.next ? { label: readiness.next.label, href: readiness.next.href } : null } : null}
      links={[
        ...(can('registrations.manage') && productModulesEnabled() ? [{ href: `/admin/learners?offering=${offering.id}`, label: 'المتدربون' }, { href: `/admin/enrollments/${offering.id}`, label: 'تقرير الدفعة' }] : []),
        ...(offering.status === 'published' && course.status === 'published' ? [{ href: `/courses/${course.slug}`, label: 'عرض الدورة في الكتالوج ↗' }] : []),
      ]} />
    {canPublish && <PublicationPanel advice={courseAdvice(course)} title={offering.status === 'closed' ? 'إعادة فتح التسجيل في هذه الدفعة' : 'نشر هذه الدفعة للمتدربين'} description={course.status === 'archived' ? 'الدورة مؤرشفة. استعدها أولًا، ثم استكمل متطلبات نشر الدفعة.' : course.status === 'published' ? 'صفحة الدورة منشورة. هذه الدفعة لها حالة نشر مستقلة؛ استخدم الزر لإظهار موعدها وتفاصيلها.' : 'ينشر هذا الزر معلومات الدورة وهذه الدفعة معًا بعد استكمال المتطلبات الموضحة.'} checks={publicationChecks}><>{course.status === 'archived' ? <Link className="button" href={`/admin/training/courses/${course.id}#training-publication`}>استعادة الدورة</Link> : <PublishOfferingForm offering={offering} course={course} disabled={!readiness.ready} />}</></PublicationPanel>}
    {offering.status === 'published' && <div className="training-publication-status"><p>{course.status === 'published' ? 'هذه الدفعة منشورة. تظهر للمتدربين في صفحة الدورة ما دامت جارية أو قادمة.' : 'الدفعة منشورة، لكنها لا تظهر للزوار حتى تُنشر صفحة الدورة.'}</p>{course.status === 'published' ? <Link className="button secondary" href={`/courses/${course.slug}`}>عرض الدورة المنشورة</Link> : <Link className="button secondary" href={`/admin/training/courses/${course.id}`}>مراجعة نشر الدورة</Link>}</div>}
    <EditorTabs mobileSelect initialTab={resolveOfferingTab(query.tab).tab ?? 'overview'} label="إدارة الدفعة" tabs={[
      { id: 'overview', label: OFFERING_TAB_LABELS.overview, content: <div className="offering-stack">{publish}<div id="details">{details}</div></div> },
      ...(learning ? [{ id: 'learners', label: OFFERING_TAB_LABELS.learners, count: learning.learners.length, content: <div className="offering-stack">
        {can('registrations.manage') && <section id="roster" aria-label="المسجلون"><div className="actions"><Link className="button secondary" href={`/admin/learners?offering=${offering.id}`}>عرض المتدربين</Link></div><RegistrationRoster offering={id} /></section>}
        <section id="attendance" aria-label="الحضور والنتائج" className="product-shell"><SessionDeliveries offering={id} portal="admin" /><AttendancePanel offering={id} workspace={learning} /></section></div> },
      { id: 'content', label: OFFERING_TAB_LABELS.content, content: <div className="offering-stack">
        <section id="materials" aria-label="المحتوى" className="product-shell"><MeetingLinksPanel offering={id} workspace={learning} /><MaterialsPanel offering={id} workspace={learning} /></section>
        <section id="activities" aria-label="الاختبارات والواجبات" className="product-shell"><Assessments offering={id} portal="staff" learners={learning.learners} resultsPortal="admin" /><Activities offering={id} portal="admin" /></section></div> }] : []),
      { id: 'sessions', label: OFFERING_TAB_LABELS.sessions, content: <div id="sessions">{schedule}</div> },
      ...(learning || (can('registrations.manage') && productModulesEnabled()) ? [{ id: 'certificates', label: OFFERING_TAB_LABELS.certificates, content: <div className="offering-stack">
        {learning && can('certificates.issue') && <section id="issued" aria-label="الشهادات"><CertificatesAdmin offering={id} /></section>}
        {learning && <section id="report" aria-label="تقرير التعلم"><LearningReport offering={id} portal="admin" /></section>}
        {can('registrations.manage') && productModulesEnabled() && <section id="enrollment-report" aria-label="تقرير الدفعة"><ReportLink href={`/admin/enrollments/${id}`} title="تقرير الدفعة" description="الإشغال ومنحنى التسجيل اليومي ونسبة الحضور والواجبات والاختبارات والشهادات، وكشف المسجلين ببياناتهم مع الأهلية للشهادة. يمكن تصديره أو طباعته." label="فتح تقرير الدفعة" /></section>}</div> }] : []),
    ]} />
  </>;
}

