import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getCourse } from '@/lib/catalog';
import { productModulesEnabled } from '@/lib/product/config';
import { formatHalalas, formatMakkahDate, registrationWindow, type Offering } from '@/lib/catalog-data';
import { coursePageHref, readCoursePageQuery, type CoursePageQuery, type PublicCourseResult } from '@/lib/catalog-pages';
import styles from '@/components/catalog.module.css';
export const dynamic = 'force-dynamic';

type CoursePageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function coursePageQueryKey(values: Record<string, string | string[] | undefined>) {
  return JSON.stringify(Object.entries(values).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)));
}

const readCourseRoute = cache(async (slug: string, queryKey: string) => {
  const values = Object.fromEntries(JSON.parse(queryKey) as Array<[string, string | string[]]>);
  const query = readCoursePageQuery(values);
  return { query, result: await getCourse(slug, query) };
});

export async function generateMetadata({ params, searchParams }: CoursePageProps): Promise<Metadata> {
  const [{ slug }, values] = await Promise.all([params, searchParams]);
  const { result } = await readCourseRoute(slug, coursePageQueryKey(values));
  return { title: result.course?.title ?? 'تفاصيل الدورة' };
}

const count = (value: number) => new Intl.NumberFormat('ar-SA').format(value);

function OfferingDetails({ offering, now }: { offering: Offering; now: Date }) {
  const window = registrationWindow(offering, now);
  const threshold = offering.attendance_threshold_bps;
  const windowLabels = { upcoming: 'لم يبدأ موعد التسجيل', open: 'موعد التسجيل المعلن جارٍ', closed: 'التسجيل مغلق' };
  return <div className="offering">
    <span className={styles.status}>{windowLabels[window]}</span>
    <h3>دفعة <time dateTime={offering.starts_at}>{formatMakkahDate(offering.starts_at, true)}</time></h3>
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
    {productModulesEnabled() && offering.price_halalas===0 && window==='open' ? <p><Link className="button" href={`/enroll/${offering.id}`}>مراجعة التسجيل المجاني</Link></p> : <p className="hint">خدمة التسجيل الإلكتروني غير متاحة حاليًا.</p>}
    {(offering.completion_requirements || (Number.isInteger(threshold) && threshold! >= 0 && threshold! <= 10000)) && <details className={styles.details}>
      <summary>متطلبات إتمام الدفعة</summary>
      {Number.isInteger(threshold) && threshold! >= 0 && threshold! <= 10000 && <p>الحد الأدنى للحضور: {new Intl.NumberFormat('ar-SA', { style: 'percent', maximumFractionDigits: 2 }).format(threshold! / 10000)} من الوقت التدريبي المطلوب.</p>}
      {offering.completion_requirements && <p className={styles.description}>{offering.completion_requirements}</p>}
    </details>}
  </div>;
}

function OfferingProgram({ slug, query, result }: { slug: string; query: CoursePageQuery; result: PublicCourseResult }) {
  // Keep pagination tied to the displayed offering, even when it was selected by default.
  const selectedQuery = { ...query, offeringId: result.selected_offering?.id ?? query.offeringId };
  return <div className={styles.program}>
    <section id="offering-sessions" aria-labelledby="sessions-heading" className={styles.programSection}>
      <h3 id="sessions-heading">جدول جلسات هذه الدفعة</h3>
      <p className="hint">الجلسات في هذه الصفحة: {count(result.sessions.length)}{result.sessions_has_more ? '، وتتوفر جلسات أخرى في الصفحة التالية.' : ''}</p>
      {result.sessions.length ? <ul className={styles.sessions}>{result.sessions.map((session) => <li key={session.id}>
        <h4>{session.title}</h4>
        <p>من <time dateTime={session.starts_at}>{formatMakkahDate(session.starts_at, true)}</time></p>
        <p>إلى <time dateTime={session.ends_at}>{formatMakkahDate(session.ends_at, true)}</time></p>
      </li>)}</ul> : <p>{query.sessionCursor ? 'لا توجد جلسات أخرى في هذه الصفحة. يمكنك العودة إلى بداية الجدول.' : 'لم يُعلن جدول جلسات هذه الدفعة بعد.'}</p>}
      {(query.sessionCursor || result.sessions_has_more) && <nav className={styles.pagination} aria-label="صفحات جلسات الدفعة المحددة">
        {query.sessionCursor && <Link className="button secondary" href={`${coursePageHref(slug, selectedQuery, { sessionCursor: null })}#offering-sessions`}>بداية جدول الجلسات</Link>}
        {result.sessions_has_more && result.sessions_next_cursor && <Link className="button secondary" href={`${coursePageHref(slug, selectedQuery, { sessionCursor: result.sessions_next_cursor })}#offering-sessions`}>الجلسات التالية</Link>}
      </nav>}
    </section>
    <section id="offering-trainers" aria-labelledby="trainers-heading" className={styles.programSection}>
      <h3 id="trainers-heading">فريق تدريب هذه الدفعة</h3>
      <p className="hint">المدربون في هذه الصفحة: {count(result.trainers.length)}{result.trainers_has_more ? '، ويتوفر مدربون آخرون في الصفحة التالية.' : ''}</p>
      {result.trainers.length ? result.trainers.map((trainer) => <div className={styles.trainer} key={trainer.id}>
        <h4>{trainer.display_name}</h4>
        {trainer.specialty && <p>{trainer.specialty}</p>}
        {trainer.bio && <p className={styles.description}>{trainer.bio}</p>}
      </div>) : <p>{query.trainerCursor ? 'لا يوجد مدربون آخرون في هذه الصفحة. يمكنك العودة إلى بداية القائمة.' : 'سيُعلن فريق تدريب هذه الدفعة قريبًا.'}</p>}
      {(query.trainerCursor || result.trainers_has_more) && <nav className={styles.pagination} aria-label="صفحات مدربي الدفعة المحددة">
        {query.trainerCursor && <Link className="button secondary" href={`${coursePageHref(slug, selectedQuery, { trainerCursor: null })}#offering-trainers`}>بداية قائمة المدربين</Link>}
        {result.trainers_has_more && result.trainers_next_cursor && <Link className="button secondary" href={`${coursePageHref(slug, selectedQuery, { trainerCursor: result.trainers_next_cursor })}#offering-trainers`}>المدربون التاليون</Link>}
      </nav>}
    </section>
  </div>;
}

export default async function CoursePage({ params, searchParams }: CoursePageProps) {
  const [{ slug }, values] = await Promise.all([params, searchParams]);
  const { query, result } = await readCourseRoute(slug, coursePageQueryKey(values));
  const { course, offerings, state, selected_offering: selected } = result;
  const retryUrl = coursePageHref(slug, query);
  if (state === 'unconfigured' || state === 'error') return <main id="main" tabIndex={-1} className="container section"><Link href="/courses">العودة إلى الدورات</Link><div className="empty" role="status"><h1>{state === 'unconfigured' ? 'تفاصيل الدورات غير متاحة حاليًا' : 'تعذر تحميل تفاصيل الدورة'}</h1><p>{state === 'unconfigured' ? 'خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.' : 'لم نتمكن من جلب تفاصيل الدورة الآن. يرجى المحاولة مرة أخرى بعد قليل.'}</p><a className="button secondary" href={retryUrl}>إعادة المحاولة</a></div></main>;
  if (!course) notFound();
  const now = new Date();
  return <main id="main" tabIndex={-1} className="container section">
    <Link href="/courses">العودة إلى الدورات</Link>
    <div className="page-heading"><span className="eyebrow">{course.category?.name ?? 'مركز راز للتدريب'}</span><h1>{course.title}</h1><p className="lead">{course.summary}</p></div>
    <div className="detail-grid">
      <div className={styles.stack}>
        <section className="panel"><h2>ماذا ستتعلم؟</h2>{course.outcomes.length ? <ul className="outcomes">{course.outcomes.map((outcome, i) => <li key={i}>{outcome}</li>)}</ul> : <p>ستُعلن مخرجات هذه الدورة قريبًا.</p>}</section>
        {course.audience && <section className="panel"><h2>لمن هذه الدورة؟</h2><p className={styles.description}>{course.audience}</p></section>}
        {course.prerequisites && <section className="panel"><h2>قبل الالتحاق</h2><p className={styles.description}>{course.prerequisites}</p></section>}
      </div>
      <section id="course-offerings" className="panel" aria-labelledby="offerings-heading"><h2 id="offerings-heading">الدفعات والمواعيد</h2><p className="hint">جميع المواعيد بتوقيت مكة المكرمة (UTC+3).</p>
        {offerings.length ? <>
          <p className={styles.resultCount}>اختر دفعة لعرض تفاصيلها وبرنامجها. الدفعات في هذه الصفحة: {count(offerings.length)}{result.offerings_has_more ? '، وتتوفر مواعيد أخرى في الصفحة التالية.' : ''}</p>
          <ul className={styles.offeringChoices}>{offerings.map((offering) => <li key={offering.id}>
            <Link className={styles.offeringChoice} aria-current={selected?.id === offering.id ? 'true' : undefined} href={`${coursePageHref(slug, query, { offeringId: offering.id, sessionCursor: null, trainerCursor: null })}#selected-offering`}>
              <span className={styles.choiceTitle}>دفعة <time dateTime={offering.starts_at}>{formatMakkahDate(offering.starts_at, true)}</time></span>
              <span className={styles.choiceMeta}>{offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري'} · {formatHalalas(offering.price_halalas)}</span>
              <span className={styles.choiceAction}>{selected?.id === offering.id ? 'الدفعة المحددة' : 'عرض تفاصيل هذه الدفعة'}</span>
            </Link>
          </li>)}</ul>
        </> : <p className={styles.resultCount}>{query.offeringCursor ? 'لا توجد دفعات أخرى في هذه الصفحة. يمكنك العودة إلى بداية المواعيد.' : 'لا توجد دفعات جارية أو قادمة معلنة حاليًا. سيُعلن موعد الدفعة القادمة هنا.'}</p>}
        {(query.offeringCursor || result.offerings_has_more) && <nav className={styles.pagination} aria-label="صفحات دفعات الدورة">
          {query.offeringCursor && <Link className="button secondary" href={`${coursePageHref(slug, query, { offeringCursor: null, offeringId: null, sessionCursor: null, trainerCursor: null })}#course-offerings`}>بداية مواعيد الدفعات</Link>}
          {result.offerings_has_more && result.offerings_next_cursor && <Link className="button secondary" href={`${coursePageHref(slug, query, { offeringCursor: result.offerings_next_cursor, offeringId: null, sessionCursor: null, trainerCursor: null })}#course-offerings`}>الدفعات التالية</Link>}
        </nav>}
      </section>
    </div>
    {result.selection_unavailable && <section id="selected-offering" className={styles.selectionNotice} role="status"><h2>الدفعة المحددة غير متاحة</h2><p>قد تكون انتهت أو لم تعد معلنة. اختر إحدى الدفعات المتاحة لعرض تفاصيلها.</p><Link className="button secondary" href={`${coursePageHref(slug, query, { offeringCursor: null, offeringId: null, sessionCursor: null, trainerCursor: null })}#course-offerings`}>عرض الدفعات المتاحة</Link></section>}
    {selected && <section id="selected-offering" className={`panel ${styles.selectedOffering}`} aria-labelledby="selected-heading">
      <span className="eyebrow">اختيارك الحالي</span><h2 id="selected-heading">تفاصيل الدفعة المحددة</h2>
      <p className="hint">جميع المواعيد بتوقيت مكة المكرمة (UTC+3). الجدول والمدربون أدناه يخصون هذه الدفعة.</p>
      <OfferingDetails offering={selected} now={now} />
      <OfferingProgram slug={slug} query={query} result={result} />
    </section>}
  </main>;
}

