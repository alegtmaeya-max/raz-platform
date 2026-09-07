import Link from 'next/link';
import { notFound } from 'next/navigation';
import { readTrainingWorkspace } from '@/lib/training/server';
import { OfferingForm, SessionForm, TrainerAssignmentForm, TransitionForm } from '@/components/training/entity-forms';
import { StatusBadge, TrainingHeading, makkahDate, trainingMoney } from '@/components/training/display';

export default async function TrainingOfferingDetail({ params }: { params: Promise<{ id: string }> }) {
  const [data, { id }] = await Promise.all([readTrainingWorkspace(), params]);
  const offering = data.offerings.find((item) => item.id === id);
  const course = data.courses.find((item) => item.id === offering?.course_id);
  if (!offering || !course) notFound();
  const sessions = data.sessions.filter((item) => item.offering_id === offering.id).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const activeSessions = sessions.filter((item) => item.active);
  const assignedIds = new Set(data.assignments.filter((assignment) => assignment.offering_id === offering.id && assignment.active).map((assignment) => assignment.trainer_id));
  const assignedTrainers = data.trainers.filter((trainer) => assignedIds.has(trainer.id));
  const activeTrainers = assignedTrainers.filter((trainer) => trainer.active);
  const archived = offering.status === 'archived';
  const publicationChecks = [
    { text: 'الدورة منشورة', ready: course.status === 'published' },
    { text: 'مدرب مفعّل مسند إلى الدفعة', ready: activeTrainers.length > 0 },
    { text: 'جلسة قائمة واحدة على الأقل', ready: activeSessions.length > 0 },
    { text: 'متطلبات إكمال واضحة', ready: Boolean(offering.completion_requirements.trim()) },
    { text: 'موعد إغلاق التسجيل لم يمضِ', ready: new Date(offering.registration_closes_at).getTime() > Date.now() },
    { text: offering.delivery_mode === 'in_person' ? 'موقع التدريب الحضوري محدد' : 'طريقة التدريب محددة', ready: offering.delivery_mode === 'online' || Boolean(offering.location.trim()) },
  ];
  return <><TrainingHeading title={`دفعة ${course.title}`} description={`${makkahDate(offering.starts_at)} — جميع المواعيد بتوقيت مكة المكرمة.`} back={{ href: `/admin/training/courses/${course.id}`, label: 'العودة إلى الدورة ودفعاتها' }} />
    <div className="training-detail-bar"><StatusBadge status={offering.status} /><span>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}</span><strong>{trainingMoney(offering.price_halalas)}</strong><span>{offering.occupied_seats.toLocaleString('ar-SA')} / {offering.capacity.toLocaleString('ar-SA')} مقعد مشغول</span></div>
    <nav className="training-anchor-nav" aria-label="أجزاء الدفعة"><a href="#offering-details">بيانات الدفعة</a><a href="#offering-sessions">الجلسات</a><a href="#offering-trainers">المدربون</a><a href="#offering-publish">حالة النشر</a><a href="#offering-preview">المعاينة</a></nav>
    <section className="panel training-section" id="offering-details"><h2>بيانات الدفعة</h2><OfferingForm key={offering.version} item={offering} courseId={course.id} /></section>
    <section className="training-section" id="offering-sessions"><div className="training-section-heading"><h2>جلسات التدريب</h2><span className="hint">{activeSessions.length.toLocaleString('ar-SA')} جلسة قائمة</span></div><p className="hint">يُفحص تداخل الجلسات ومواعيد المدربين عند النشر وعند تعديل جدول دفعة منشورة.</p>
      {archived && <p className="notice training-section">الجدول محفوظ للقراءة لأن الدفعة مؤرشفة.</p>}
      {sessions.length ? <div className="training-list training-section">{sessions.map((session) => <article className="panel" key={`${session.id}:${session.version}`}><div className="training-section-heading"><h3>{session.title}</h3><span className={`training-status training-status-${session.active ? 'published' : 'archived'}`}>{session.active ? 'قائمة' : 'ملغاة'}</span></div><p>{makkahDate(session.starts_at)} إلى {makkahDate(session.ends_at)}</p>{!archived && <details className="training-edit"><summary>{offering.occupied_seats > 0 ? 'تعديل عنوان الجلسة' : 'تعديل الجلسة أو إلغاؤها'}</summary><SessionForm item={session} offering={offering} /></details>}</article>)}</div> : <div className="empty training-empty"><h3>{archived || offering.occupied_seats > 0 ? 'لا توجد جلسات محفوظة' : 'أضف جدول هذه الدفعة'}</h3><p>يلزم وجود جلسة قائمة واحدة على الأقل قبل النشر.</p></div>}
      {!archived && offering.occupied_seats === 0 && <details className="panel training-create training-section" open={!sessions.length}><summary>إضافة جلسة</summary><SessionForm key={`new-session:${offering.id}:${offering.version}`} offering={offering} /></details>}
      {!archived && offering.occupied_seats > 0 && <p className="notice training-section">لا يمكن إضافة جلسات أو تغيير مواعيد الجدول لدفعة لها تسجيلات قائمة في هذه المرحلة.</p>}
    </section>
    <section className="panel training-section" id="offering-trainers"><h2>مدربو الدفعة</h2>{assignedTrainers.length ? <ul className="training-trainer-list">{assignedTrainers.map((trainer) => <li key={trainer.id}><div><strong>{trainer.display_name}</strong><p className="hint">{trainer.specialty || 'لم يُحدّد التخصص'}{trainer.user_id ? ' · مرتبط بحساب مدرب' : ' · ملف عرض'}</p></div>{!trainer.active && <span className="training-status training-status-archived">غير مفعّل</span>}</li>)}</ul> : <p className="notice">لم يُسند مدرب إلى هذه الدفعة بعد.</p>}
      {archived ? <p className="hint training-meta">إسنادات المدربين محفوظة للقراءة لأن الدفعة مؤرشفة.</p> : data.trainers.length ? <details className="training-edit" open={!assignedTrainers.length}><summary>إسناد مدرب أو إلغاء إسناده</summary><TrainerAssignmentForm key={`assign:${offering.version}`} offering={offering} trainers={data.trainers} /></details> : <div className="training-card-footer"><p>أنشئ ملف المدرب أولًا، ثم عُد لإسناده إلى هذه الدفعة.</p><Link className="button secondary" href="/admin/training/trainers#new-trainer">إضافة مدرب</Link></div>}
    </section>
    <section className="panel training-section" id="offering-publish"><h2>جاهزية النشر وحالة الدفعة</h2><ul className="training-checks">{publicationChecks.map((check) => <li key={check.text} data-ready={check.ready}><span aria-hidden="true">{check.ready ? '✓' : '○'}</span>{check.text}<span className="hint">{check.ready ? 'مكتمل' : 'مطلوب'}</span></li>)}</ul><p className="hint">هذه قائمة مساعدة. عند الحفظ والنشر يجري فحص المواعيد وسعة الدفعة وتعارضات المدربين على البيانات الحالية.</p><TransitionForm key={`transition:${offering.version}`} entity="offering" item={offering} /></section>
    <section className="panel training-section training-preview" id="offering-preview"><span className="eyebrow">معاينة بيانات الدفعة</span><h2>{course.title}</h2><p className="training-preserve">{course.summary}</p><dl className="training-facts"><div><dt>الموعد</dt><dd>{makkahDate(offering.starts_at)} إلى {makkahDate(offering.ends_at)}</dd></div><div><dt>طريقة التدريب</dt><dd>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}{offering.location ? ` — ${offering.location}` : ''}</dd></div><div><dt>السعر</dt><dd>{trainingMoney(offering.price_halalas)}</dd></div><div><dt>فترة التسجيل</dt><dd>{makkahDate(offering.registration_opens_at)} إلى {makkahDate(offering.registration_closes_at)}</dd></div><div><dt>الحد الأدنى للحضور</dt><dd>{(offering.attendance_threshold_bps / 100).toLocaleString('ar-SA')}٪</dd></div><div><dt>المدربون</dt><dd>{activeTrainers.map((trainer) => trainer.display_name).join('، ') || 'لم يُسند مدرب مفعّل بعد'}</dd></div></dl>
      <h3>متطلبات الإكمال</h3><p className="training-preserve">{offering.completion_requirements || 'لم تُستكمل متطلبات الإكمال بعد.'}</p>{activeSessions.length > 0 && <><h3>الجدول التدريبي</h3><ol className="training-preview-sessions">{activeSessions.map((session) => <li key={session.id}><strong>{session.title}</strong><p>{makkahDate(session.starts_at)} إلى {makkahDate(session.ends_at)}</p></li>)}</ol></>}
      {offering.status === 'published' && course.status === 'published' && <div className="actions"><Link className="button secondary" href={`/courses/${course.slug}`}>عرض الدورة في الكتالوج</Link></div>}
    </section>
  </>;
}
