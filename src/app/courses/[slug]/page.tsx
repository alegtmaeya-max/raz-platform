import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCourse } from '@/lib/catalog';
import { formatHalalas, formatMakkahDate, registrationWindow, type Offering } from '@/lib/catalog-data';
import styles from '@/components/catalog.module.css';
export const dynamic = 'force-dynamic';

function OfferingDetails({ offering, now }: { offering: Offering; now: Date }) {
  const window = registrationWindow(offering, now);
  const threshold = offering.attendance_threshold_bps;
  const windowLabels = { upcoming: 'لم يبدأ موعد التسجيل', open: 'موعد التسجيل المعلن جارٍ', closed: 'التسجيل مغلق' };
  return <article className="offering">
    <span className={styles.status}>{windowLabels[window]}</span>
    <h3>{formatMakkahDate(offering.starts_at)}</h3>
    <dl className={styles.facts}>
      <div><dt>طريقة التقديم</dt><dd>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'}</dd></div>
      {offering.delivery_mode === 'in_person' && offering.location && <div><dt>المكان</dt><dd>{offering.location}</dd></div>}
      <div><dt>البداية</dt><dd><time dateTime={offering.starts_at}>{formatMakkahDate(offering.starts_at, true)}</time></dd></div>
      <div><dt>النهاية</dt><dd><time dateTime={offering.ends_at}>{formatMakkahDate(offering.ends_at, true)}</time></dd></div>
      {offering.registration_opens_at && <div><dt>بدء التسجيل</dt><dd><time dateTime={offering.registration_opens_at}>{formatMakkahDate(offering.registration_opens_at, true)}</time></dd></div>}
      {offering.registration_closes_at && <div><dt>إغلاق التسجيل</dt><dd><time dateTime={offering.registration_closes_at}>{formatMakkahDate(offering.registration_closes_at, true)}</time></dd></div>}
      {Number.isSafeInteger(offering.capacity) && (offering.capacity ?? 0) > 0 && <div><dt>السعة الإجمالية</dt><dd>{new Intl.NumberFormat('ar-SA').format(offering.capacity!)} متدربًا</dd></div>}
    </dl>
    <strong>{formatHalalas(offering.price_halalas)}</strong>
    <p className="hint">خدمة التسجيل الإلكتروني غير متاحة حاليًا.</p>
    {(offering.completion_requirements || (Number.isInteger(threshold) && threshold! >= 0 && threshold! <= 10000)) && <details className={styles.details}>
      <summary>متطلبات إتمام الدفعة</summary>
      {Number.isInteger(threshold) && threshold! >= 0 && threshold! <= 10000 && <p>الحد الأدنى للحضور: {new Intl.NumberFormat('ar-SA', { style: 'percent', maximumFractionDigits: 2 }).format(threshold! / 10000)} من الوقت التدريبي المطلوب.</p>}
      {offering.completion_requirements && <p className={styles.description}>{offering.completion_requirements}</p>}
    </details>}
    {!!offering.sessions?.length && <details className={styles.details}>
      <summary>جدول الجلسات ({new Intl.NumberFormat('ar-SA').format(offering.sessions.length)})</summary>
      <ol className={styles.sessions}>{offering.sessions.map((session) => <li key={session.id}>
        <h4>{session.title}</h4>
        <p>من <time dateTime={session.starts_at}>{formatMakkahDate(session.starts_at, true)}</time></p>
        <p>إلى <time dateTime={session.ends_at}>{formatMakkahDate(session.ends_at, true)}</time></p>
      </li>)}</ol>
    </details>}
    {!!offering.trainers?.length && <details className={styles.details}>
      <summary>فريق التدريب</summary>
      {offering.trainers.map((trainer) => <div className={styles.trainer} key={trainer.id}>
        <h4>{trainer.display_name}</h4>
        {trainer.specialty && <p>{trainer.specialty}</p>}
        {trainer.bio && <p className={styles.description}>{trainer.bio}</p>}
      </div>)}
    </details>}
  </article>;
}

export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { course, offerings, state } = await getCourse(slug);
  const retryUrl = `/courses/${encodeURIComponent(slug)}`;
  if (state === 'unconfigured' || state === 'error') return <main id="main" className="container section"><Link href="/courses">العودة إلى الدورات</Link><div className="empty" role="status"><h1>{state === 'unconfigured' ? 'تفاصيل الدورات غير متاحة حاليًا' : 'تعذر تحميل تفاصيل الدورة'}</h1><p>{state === 'unconfigured' ? 'خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.' : 'لم نتمكن من جلب تفاصيل الدورة الآن. يرجى المحاولة مرة أخرى بعد قليل.'}</p><a className="button secondary" href={retryUrl}>إعادة المحاولة</a></div></main>;
  if (!course) notFound();
  const now = new Date();
  return <main id="main" className="container section">
    <Link href="/courses">العودة إلى الدورات</Link>
    <div className="page-heading"><span className="eyebrow">{course.category?.name ?? 'مركز راز للتدريب'}</span><h1>{course.title}</h1><p className="lead">{course.summary}</p></div>
    <div className="detail-grid">
      <div className={styles.stack}>
        <section className="panel"><h2>ماذا ستتعلم؟</h2>{course.outcomes.length ? <ul className="outcomes">{course.outcomes.map((outcome, i) => <li key={i}>{outcome}</li>)}</ul> : <p>ستُعلن مخرجات هذه الدورة قريبًا.</p>}</section>
        {course.audience && <section className="panel"><h2>لمن هذه الدورة؟</h2><p className={styles.description}>{course.audience}</p></section>}
        {course.prerequisites && <section className="panel"><h2>قبل الالتحاق</h2><p className={styles.description}>{course.prerequisites}</p></section>}
      </div>
      <section className="panel"><h2>الدفعات والمواعيد</h2><p className="hint">جميع المواعيد بتوقيت مكة المكرمة (UTC+3).</p>
        {state === 'offerings_error' ? <div role="status"><p>تعذر تحميل مواعيد الدفعات. تفاصيل الدورة متاحة، ويمكنك إعادة المحاولة للاطلاع على المواعيد.</p><a className="button secondary" href={retryUrl}>إعادة المحاولة</a></div>
          : offerings.length ? offerings.map((offering) => <OfferingDetails key={offering.id} offering={offering} now={now} />)
            : <p>لا توجد دفعات جارية أو قادمة معلنة حاليًا. سيُعلن موعد الدفعة القادمة هنا.</p>}
      </section>
    </div>
  </main>;
}
