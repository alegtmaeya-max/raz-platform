import Link from 'next/link';
import { notFound } from 'next/navigation';
import { readTrainingWorkspace } from '@/lib/training/server';
import { OfferingForm, SessionForm, TrainerAssignmentForm, UnassignTrainerForm, PublishOfferingForm, TransitionForm } from '@/components/training/entity-forms';
import { InlineTrainer } from '@/components/training/editor-inline-forms';
import { EditorTabs } from '@/components/training/editor-tabs';
import { ReadinessList, StatusBadge, TrainingHeading, makkahDate, trainingMoney } from '@/components/training/display';

export default async function TrainingOfferingDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [data, { id }, query] = await Promise.all([readTrainingWorkspace(), params, searchParams]);
  const offering = data.offerings.find((item) => item.id === id);
  const course = data.courses.find((item) => item.id === offering?.course_id);
  if (!offering || !course) notFound();
  const sessions = data.sessions.filter((item) => item.offering_id === offering.id).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const activeSessions = sessions.filter((item) => item.active);
  const assignedIds = new Set(data.assignments.filter((assignment) => assignment.offering_id === offering.id && assignment.active).map((assignment) => assignment.trainer_id));
  const assignedTrainers = data.trainers.filter((trainer) => assignedIds.has(trainer.id));
  const activeTrainers = assignedTrainers.filter((trainer) => trainer.active);
  const eligibleTrainerAccounts = new Set(data.trainer_accounts.map((account) => account.user_id));
  const unavailableLinkedTrainers = assignedTrainers.filter((trainer) => trainer.user_id !== null && !eligibleTrainerAccounts.has(trainer.user_id));
  const archived = offering.status === 'archived';
  const detailHref = `/admin/training/offerings/${offering.id}?tab=details`;
  const scheduleHref = `/admin/training/offerings/${offering.id}?tab=schedule`;
  const category = data.categories.find((item) => item.id === course.category_id);
  const publicationChecks = [
    { text: 'بيانات الدورة مكتملة وغير مؤرشفة', ready: course.status !== 'archived' && Boolean(category?.active) && course.outcomes.some((outcome) => outcome.trim()) && Boolean(course.audience.trim()), href: `/admin/training/courses/${course.id}?tab=info` },
    { text: unavailableLinkedTrainers.length ? 'تحديث حساب المدرب المرتبط' : 'مدرب مفعّل للدفعة', ready: activeTrainers.length > 0 && unavailableLinkedTrainers.length === 0, href: unavailableLinkedTrainers.length ? `/admin/training/trainers?q=${encodeURIComponent(unavailableLinkedTrainers[0].display_name)}` : scheduleHref },
    { text: 'جلسة تدريب واحدة على الأقل', ready: activeSessions.length > 0, href: scheduleHref },
    { text: 'متطلبات الإكمال', ready: Boolean(offering.completion_requirements.trim()), href: detailHref },
    { text: 'موعد التسجيل متاح', ready: new Date(offering.registration_closes_at).getTime() > Date.now(), href: detailHref },
    { text: 'طريقة التدريب وموقعه', ready: offering.delivery_mode === 'online' || Boolean(offering.location.trim()), href: detailHref },
  ];
  const complete = publicationChecks.filter((check) => check.ready).length;
  const details = <section className="panel training-editor-card"><div className="training-section-heading"><div><h2>المواعيد والتسجيل</h2><p className="hint">اضبط الموعد والسعر والمقاعد. تبقى جلسات التدريب والمدربون في القسم المجاور.</p></div><span className="training-timezone">توقيت مكة</span></div><OfferingForm key={offering.id} item={offering} courseId={course.id} /></section>;
  const schedule = <div className="training-schedule-grid"><section className="panel training-editor-card"><div className="training-section-heading"><div><h2>جدول الجلسات</h2><p className="hint">{activeSessions.length.toLocaleString('ar-SA')} جلسة قائمة · توقيت مكة</p></div></div>
    {archived && <p className="notice">الجدول محفوظ للقراءة لأن الدفعة مؤرشفة.</p>}
    {sessions.length ? <div className="training-session-list">{sessions.map((session, index) => <article className="training-session-row" key={session.id}><div className="training-session-number" aria-hidden="true">{(index + 1).toLocaleString('ar-SA')}</div><div className="training-session-body"><div className="training-section-heading"><h3>{session.title}</h3>{!session.active && <span className="training-status training-status-archived">ملغاة</span>}</div><p>{makkahDate(session.starts_at)}</p><p className="hint">إلى {makkahDate(session.ends_at)}</p>{!archived && <details className="training-edit"><summary>تعديل الجلسة</summary><SessionForm item={session} offering={offering} /></details>}</div></article>)}</div> : <div className="training-quiet-empty"><h3>أضف أول جلسة</h3><p>اكتب عنوانها وحدّد موعدها داخل فترة الدفعة.</p></div>}
    {!archived && offering.occupied_seats === 0 && <details className="training-create training-batch-create" open={!sessions.length}><summary><span aria-hidden="true">＋ </span>إضافة جلسة</summary><SessionForm key={`new-session:${offering.id}`} offering={offering} /></details>}
    {!archived && offering.occupied_seats > 0 && <p className="notice training-section">توجد تسجيلات قائمة؛ تبقى مواعيد الجدول محفوظة للمتدربين. يمكنك تعديل عناوين الجلسات.</p>}
  </section><aside className="panel training-editor-card training-trainer-card"><div className="training-section-heading"><div><h2>مدربو هذه الدفعة</h2><p className="hint">يشمل الإسناد جميع جلسات الدفعة.</p></div></div>{assignedTrainers.length ? <ul className="training-trainer-list">{assignedTrainers.map((trainer) => <li key={trainer.id}><div className="training-trainer-person"><span className="training-avatar" aria-hidden="true">{trainer.display_name.slice(0, 1)}</span><div><strong>{trainer.display_name}</strong><p className="hint">{trainer.specialty || 'مدرب الدفعة'}</p>{!trainer.active && <span className="training-status training-status-archived">غير مفعّل</span>}</div></div>{!archived && <UnassignTrainerForm offering={offering} trainer={trainer} />}</li>)}</ul> : <p className="training-quiet-empty">اختر المدرب الذي سيقدّم هذه الدفعة.</p>}
    {archived ? <p className="hint training-meta">إسنادات المدربين محفوظة للقراءة.</p> : <><div className="training-assignment-form"><TrainerAssignmentForm key={`assign:${offering.id}`} offering={offering} trainers={data.trainers} assignedIds={[...assignedIds]} /></div><InlineTrainer accounts={data.trainer_accounts} /></>}
    <p className="training-context-note">تُفحص تعارضات مواعيد المدربين عند نشر الدفعة وتحديث جدول دفعة منشورة.</p>
  </aside></div>;
  const publish = <div className="training-review-grid"><section className="panel training-editor-card training-preview"><span className="eyebrow">معاينة البيانات المحفوظة</span><h2>{course.title}</h2><p className="training-preserve">{course.summary}</p><dl className="training-facts"><div><dt>بداية التدريب</dt><dd>{makkahDate(offering.starts_at)}</dd></div><div><dt>نهاية التدريب</dt><dd>{makkahDate(offering.ends_at)}</dd></div><div><dt>طريقة التدريب</dt><dd>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}{offering.location ? ` — ${offering.location}` : ''}</dd></div><div><dt>السعر والمقاعد</dt><dd>{trainingMoney(offering.price_halalas)} · {offering.capacity.toLocaleString('ar-SA')} مقعد</dd></div><div><dt>إغلاق التسجيل</dt><dd>{makkahDate(offering.registration_closes_at)}</dd></div><div><dt>الحضور المطلوب</dt><dd>{(offering.attendance_threshold_bps / 100).toLocaleString('ar-SA')}٪</dd></div></dl><h3>المدربون</h3><p>{activeTrainers.map((trainer) => trainer.display_name).join('، ') || 'لم يُسند مدرب مفعّل بعد'}</p><h3>متطلبات الإكمال</h3><p className="training-preserve">{offering.completion_requirements || 'لم تُستكمل بعد.'}</p>{activeSessions.length > 0 && <><h3>الجلسات</h3><ol className="training-preview-sessions">{activeSessions.map((session) => <li key={session.id}><strong>{session.title}</strong><p>{makkahDate(session.starts_at)} إلى {makkahDate(session.ends_at)}</p></li>)}</ol></>}
    {offering.status === 'published' && course.status === 'published' && <div className="actions"><Link className="button secondary" href={`/courses/${course.slug}`}>عرض الدورة في الكتالوج ↗</Link></div>}
  </section><section className="panel training-editor-card"><ReadinessList checks={publicationChecks} />{(offering.status === 'draft' || offering.status === 'closed') && <><p className="training-context-note">{course.status === 'draft' ? 'تُنشر معلومات الدورة وهذه الدفعة معًا عند الضغط على زر النشر.' : 'راجع البيانات ثم انشر الدفعة ليتمكن المتدربون من الاطلاع عليها.'}</p><PublishOfferingForm course={course} offering={offering} /></>}<p className="hint training-meta">يُعاد فحص الجاهزية وتعارضات المواعيد عند النشر.</p><details className="training-edit"><summary>إدارة الحالة والأرشفة</summary><TransitionForm key={`transition:${offering.id}`} entity="offering" item={offering} hidePublish /></details></section></div>;
  return <><TrainingHeading title={`دفعة ${course.title}`} description={`${makkahDate(offering.starts_at)} — ${makkahDate(offering.ends_at)}`} back={{ href: `/admin/training/courses/${course.id}?tab=offerings`, label: course.title }} />
    <div className="training-context-bar"><div><StatusBadge status={offering.status} /><span>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}</span><strong>{trainingMoney(offering.price_halalas)}</strong></div><div><span>{activeSessions.length.toLocaleString('ar-SA')} جلسة</span><span>{activeTrainers.length.toLocaleString('ar-SA')} مدرب</span><span>جاهزية النشر {complete.toLocaleString('ar-SA')} / {publicationChecks.length.toLocaleString('ar-SA')}</span></div></div>
    <EditorTabs initialTab={query.tab ?? 'schedule'} label="إدارة الدفعة" tabs={[{ id: 'details', label: 'المواعيد والتسجيل', content: details }, { id: 'schedule', label: 'الجلسات والمدربون', content: schedule }, { id: 'publish', label: 'مراجعة ونشر', content: publish }]} />
  </>;
}
