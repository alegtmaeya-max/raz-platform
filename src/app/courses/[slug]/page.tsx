import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getCourse } from '@/lib/catalog';
import { productModulesEnabled } from '@/lib/product/config';
import { readOfferingViewer } from '@/lib/training/viewer';
import { formatHalalas, formatMakkahDate, registrationWindow, type Offering } from '@/lib/catalog-data';
import { coursePageHref, readCoursePageQuery, type CoursePageQuery, type PublicCourseResult } from '@/lib/catalog-pages';
import styles from '@/components/catalog.module.css';
import { formatPercent, westernDigits } from '@/lib/format/locale';
import { loadCourseExtras } from '@/lib/course-extras';
import { supabaseConfig } from '@/lib/config';
import { CourseCover, CourseFacts } from '@/components/course-cover';
import { InterestForm } from '@/components/interest-form';
import { loadCoursePageExtras } from '@/lib/course-page';
import type { CoursePageExtras } from '@/lib/course-page-data';
import { readMyInterests } from '@/lib/learner/interest';
import { coverSrc } from '@/lib/course-covers';
import { loadOrganization } from '@/lib/organization';
import { courseJsonLd, jsonLdScript, metaDescription, shareMetadata } from '@/lib/seo';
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
  const metadata: Metadata = { title: result.course?.title ?? 'تفاصيل الدورة' };
  const course = result.course;
  if (!course) return metadata;
  const [organization, extras] = await Promise.all([loadOrganization(), loadCourseExtras([course.id])]);
  // Share cards need a full address to a photo; the built-in default covers are SVG, which they cannot show.
  const cover = coverSrc(extras[course.id]?.cover_path, supabaseConfig()?.url ?? null, course.category?.slug);
  return { ...metadata, ...shareMetadata({
    title: course.title,
    description: metaDescription(course.summary) || `دورة ${course.title} من ${organization.name}.`,
    path: `/courses/${course.slug}`,
    siteName: organization.name,
    image: cover.startsWith('https://') ? cover : undefined,
  }) };
}

const count = (value: number) => new Intl.NumberFormat('ar-SA-u-nu-latn').format(value);

const priceLabel = (halalas: number) => halalas === 0 ? 'مجانية' : formatHalalas(halalas);
const sessionsLabel = (n: number, more: boolean) => more ? `${count(n)}+ جلسات` : n === 1 ? 'جلسة واحدة' : n === 2 ? 'جلستان' : `${count(n)} جلسات`;
const modeLabel = (offering: Offering) => offering.delivery_mode === 'online' ? 'عن بُعد' : 'حضوري';
const percent = (bps: number) => formatPercent(bps / 100, 2);

async function RegistrationAction({ offering, now }: { offering: Offering; now: Date }) {
  const window = registrationWindow(offering, now);
  if (window === 'upcoming') return <p className="booking-note" role="status">يفتح التسجيل في {offering.registration_opens_at ? <time dateTime={offering.registration_opens_at}>{formatMakkahDate(offering.registration_opens_at, true)}</time> : 'موعد يُعلن قريبًا'}.</p>;
  if (window === 'closed') return <p className="booking-note" role="status">التسجيل مغلق لهذا الموعد. اختر موعدًا آخر إن وُجد.</p>;
  if (!productModulesEnabled()) return <p className="booking-note" role="status">خدمة التسجيل الإلكتروني غير متاحة حاليًا.</p>;
  if (offering.price_halalas !== 0) return <p className="booking-note" role="status">التسجيل الإلكتروني في الدورات المدفوعة يُفعّل قريبًا. تواصل مع المركز للتسجيل.</p>;
  const viewer = await readOfferingViewer(offering.id);
  if (viewer.trainer) return <p className="booking-note" role="status">أنت مدرب هذه الدفعة ولا يمكنك التسجيل فيها كمتدرب. <Link href={`/trainer/offerings/${offering.id}`}>افتح الدفعة في مساحة المدرب</Link></p>;
  return <>
    <Link className="button large block" href={`/enroll/${offering.id}`}>سجّل في هذا الموعد</Link>
    {offering.registration_closes_at && <p className="hint booking-center">يغلق التسجيل في <time dateTime={offering.registration_closes_at}>{formatMakkahDate(offering.registration_closes_at, true)}</time></p>}
  </>;
}

function OfferingDetails({ offering }: { offering: Offering }) {
  return <div className="offering">
    <dl className={styles.facts}>
      <div><dt>طريقة التقديم</dt><dd>{modeLabel(offering)}</dd></div>
      {offering.delivery_mode === 'in_person' && offering.location && <div><dt>المكان</dt><dd>{offering.location}</dd></div>}
      <div><dt>البداية</dt><dd><time dateTime={offering.starts_at}>{formatMakkahDate(offering.starts_at, true)}</time></dd></div>
      <div><dt>النهاية</dt><dd><time dateTime={offering.ends_at}>{formatMakkahDate(offering.ends_at, true)}</time></dd></div>
      {Number.isSafeInteger(offering.capacity) && (offering.capacity ?? 0) > 0 && <div><dt>المقاعد</dt><dd>{new Intl.NumberFormat('ar-SA-u-nu-latn').format(offering.capacity!)} متدربًا</dd></div>}
    </dl>
  </div>;
}

const dayParts = (value: string) => {
  const date = new Date(value);
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', ...options }).format(date);
  return { day: part({ day: 'numeric' }), month: part({ month: 'short' }), time: part({ hour: 'numeric', minute: '2-digit' }) };
};

function OfferingProgram({ slug, query, result, descriptions }: { slug: string; query: CoursePageQuery; result: PublicCourseResult; descriptions: Record<string, string> }) {
  // Keep pagination tied to the displayed offering, even when it was selected by default.
  const selectedQuery = { ...query, offeringId: result.selected_offering?.id ?? query.offeringId };
  return <div className={styles.program}>
    <section id="offering-sessions" aria-labelledby="sessions-heading" className={styles.programSection}>
      <h3 id="sessions-heading">الجلسات</h3>
      {result.sessions.length ? <ol className={styles.sessions}>{result.sessions.map((session) => { const start = dayParts(session.starts_at); const end = dayParts(session.ends_at); return <li key={session.id}>
        <span className={styles.sessionDate} aria-hidden="true"><b>{start.day}</b>{start.month}</span>
        <div><h4>{session.title}</h4><p><time dateTime={session.starts_at}>{formatMakkahDate(session.starts_at, true)}</time> – <time dateTime={session.ends_at}>{end.time}</time></p>{descriptions[session.id] && <p className={styles.sessionNote}>{descriptions[session.id]}</p>}</div>
      </li>; })}</ol> : <p>{query.sessionCursor ? 'لا توجد جلسات أخرى.' : 'لم يُعلن جدول الجلسات بعد.'}</p>}
      {(query.sessionCursor || result.sessions_has_more) && <nav className={styles.pagination} aria-label="صفحات جلسات الموعد المحدد">
        {query.sessionCursor && <Link className="button secondary" href={`${coursePageHref(slug, selectedQuery, { sessionCursor: null })}#offering-sessions`}>أول الجلسات</Link>}
        {result.sessions_has_more && result.sessions_next_cursor && <Link className="button secondary" href={`${coursePageHref(slug, selectedQuery, { sessionCursor: result.sessions_next_cursor })}#offering-sessions`}>الجلسات التالية</Link>}
      </nav>}
    </section>
    <section id="offering-trainers" aria-labelledby="trainers-heading" className={styles.programSection}>
      <h3 id="trainers-heading">{result.trainers.length > 1 ? 'المدربون' : 'المدرب'}</h3>
      {result.trainers.length ? result.trainers.map((trainer) => <div className={styles.trainer} key={trainer.id}>
        <span className={styles.avatar} aria-hidden="true">{trainer.display_name.trim().charAt(0)}</span>
        <div><h4>{trainer.display_name}</h4>
        {trainer.specialty && <p>{trainer.specialty}</p>}
        {trainer.bio && <p className={styles.description}>{trainer.bio}</p>}</div>
      </div>) : <p>{query.trainerCursor ? 'لا يوجد مدربون آخرون.' : 'سيُعلن المدرب قريبًا.'}</p>}
      {(query.trainerCursor || result.trainers_has_more) && <nav className={styles.pagination} aria-label="صفحات مدربي الموعد المحدد">
        {query.trainerCursor && <Link className="button secondary" href={`${coursePageHref(slug, selectedQuery, { trainerCursor: null })}#offering-trainers`}>أول المدربين</Link>}
        {result.trainers_has_more && result.trainers_next_cursor && <Link className="button secondary" href={`${coursePageHref(slug, selectedQuery, { trainerCursor: result.trainers_next_cursor })}#offering-trainers`}>مدربون آخرون</Link>}
      </nav>}
    </section>
  </div>;
}

const requirementList = (certificate: NonNullable<CoursePageExtras['certificate']>) => [
  `حضور ${percent(certificate.attendance_bps)} على الأقل من الوقت التدريبي.`,
  ...(certificate.assessments ? ['اجتياز الاختبارات المطلوبة في الدورة.'] : []),
  ...(certificate.assignments ? ['تسليم الواجبات المطلوبة في الدورة.'] : []),
];

/** Until the database serves the certificate rule, show what the batch itself states (its attendance threshold), as the page did before. */
function fallbackCertificate(offering: Offering): CoursePageExtras['certificate'] {
  const threshold = offering.attendance_threshold_bps;
  return Number.isInteger(threshold) && threshold! >= 0 && threshold! <= 10000 ? { attendance_bps: threshold!, assessments: false, assignments: false } : null;
}

/** The conditions that really apply to the selected batch, from the center's certificate rule (not a general promise). */
function CertificateSection({ offering, certificate }: { offering: Offering; certificate: NonNullable<CoursePageExtras['certificate']> }) {
  return <section className="panel" aria-labelledby="certificate-heading">
    <h2 id="certificate-heading">الشهادة</h2>
    <p>تُصدر شهادة إتمام عند استيفاء الشروط التالية:</p>
    <ul className="outcomes">{requirementList(certificate).map((line) => <li key={line}>{line}</li>)}</ul>
    {offering.completion_requirements && <p className={styles.description}>{westernDigits(offering.completion_requirements)}</p>}
  </section>;
}

function FaqSection({ items }: { items: CoursePageExtras['faq'] }) {
  return <section className="panel" aria-labelledby="faq-heading">
    <h2 id="faq-heading">الأسئلة الشائعة</h2>
    <div className={styles.faq}>{items.map((item, index) => <details key={index} className={styles.faqItem}><summary>{item.q}</summary><p className={styles.description}>{item.a}</p></details>)}</div>
  </section>;
}

export default async function CoursePage({ params, searchParams }: CoursePageProps) {
  const [{ slug }, values] = await Promise.all([params, searchParams]);
  const { query, result } = await readCourseRoute(slug, coursePageQueryKey(values));
  const { course, offerings, state, selected_offering: selected } = result;
  const retryUrl = coursePageHref(slug, query);
  if (state === 'unconfigured' || state === 'error') return <main id="main" tabIndex={-1} className="container section"><Link href="/courses">العودة إلى الدورات</Link><div className="empty" role="status"><h1>{state === 'unconfigured' ? 'تفاصيل الدورات غير متاحة حاليًا' : 'تعذر تحميل تفاصيل الدورة'}</h1><p>{state === 'unconfigured' ? 'خدمة عرض الدورات لم تُفعّل بعد. يرجى العودة لاحقًا.' : 'لم نتمكن من جلب تفاصيل الدورة الآن. يرجى المحاولة مرة أخرى بعد قليل.'}</p><a className="button secondary" href={retryUrl}>إعادة المحاولة</a></div></main>;
  if (!course) notFound();
  const now = new Date();
  const extras = (await loadCourseExtras([course.id]))[course.id];
  const organization = await loadOrganization();
  // «Notify me»: when no date can be registered for now (none announced, all closed or not yet open, or no seat left).
  const needsInterest = !offerings.length || extras?.seats_left === 0 || offerings.every((offering) => registrationWindow(offering, now) !== 'open');
  const interests = needsInterest ? await readMyInterests() : { signedIn: false, items: [] };
  const page = await loadCoursePageExtras(course.slug, selected?.id ?? null);
  const interestNotice = typeof values.interest === 'string' ? values.interest : undefined;
  return <main id="main" tabIndex={-1}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(courseJsonLd(course, organization.name)) }} />
    <section className="course-hero"><div className="container">
      <nav aria-label="مسار التنقل" className="course-breadcrumbs"><Link href="/courses">الدورات</Link>{course.category && <><span aria-hidden="true">/</span><span>{course.category.name}</span></>}</nav>
      <h1>{course.title}</h1>
      <p className="lead">{course.summary}</p>
      <figure className="course-hero-cover"><CourseCover title={course.title} extras={extras} categorySlug={course.category?.slug} supabaseUrl={supabaseConfig()?.url ?? null} priority /></figure>
      <CourseFacts extras={extras} />
      {selected && <div className="course-hero-tags"><span className="badge on-dark">{modeLabel(selected)}</span><span className="badge on-dark">{priceLabel(selected.price_halalas)}</span>{result.sessions.length > 0 && <span className="badge on-dark">{sessionsLabel(result.sessions.length, result.sessions_has_more)}</span>}</div>}
    </div></section>
    <div className="container section detail-grid">
      <div className={styles.stack}>
        <section className="panel"><h2>ماذا ستتعلم؟</h2>{course.outcomes.length ? <ul className="outcomes">{course.outcomes.map((outcome, i) => <li key={i}>{outcome}</li>)}</ul> : <p>ستُعلن مخرجات هذه الدورة قريبًا.</p>}</section>
        {(course.audience || course.prerequisites) && <section className={`panel ${styles.twoCol}`}>
          {course.audience && <div><h2>لمن هذه الدورة؟</h2><p className={styles.description}>{course.audience}</p></div>}
          {course.prerequisites && <div><h2>قبل أن تبدأ</h2><p className={styles.description}>{course.prerequisites}</p></div>}
        </section>}
        {result.selection_unavailable && <section id="selected-offering" className={styles.selectionNotice} role="status"><h2>الموعد المحدد غير متاح</h2><p>قد يكون انتهى أو لم يعد معلنًا. اختر أحد المواعيد المتاحة.</p><Link className="button secondary" href={`${coursePageHref(slug, query, { offeringCursor: null, offeringId: null, sessionCursor: null, trainerCursor: null })}#course-offerings`}>عرض المواعيد المتاحة</Link></section>}
        {selected && <section id="selected-offering" className={`panel ${styles.selectedOffering}`} aria-labelledby="selected-heading">
          <div className={styles.programHeading}><h2 id="selected-heading">برنامج الدورة</h2><span className="hint">بتوقيت مكة المكرمة</span></div>
          <OfferingProgram slug={slug} query={query} result={result} descriptions={page?.descriptions ?? {}} />
        </section>}
        {selected && (certificate => certificate && <CertificateSection offering={selected} certificate={certificate} />)(page?.certificate ?? fallbackCertificate(selected))}
        {page && page.faq.length > 0 && <FaqSection items={page.faq} />}
      </div>
      <aside id="course-offerings" className={`panel ${styles.booking}`} aria-labelledby="offerings-heading">
        {selected && <strong className={styles.price}>{priceLabel(selected.price_halalas)}</strong>}
        <h2 id="offerings-heading" className={styles.bookingTitle}>{offerings.length > 1 ? 'اختر الموعد المناسب لك' : 'موعد الدورة'}</h2>
        {offerings.length ? <ul className={styles.offeringChoices}>{offerings.map((offering) => <li key={offering.id}>
          <Link className={styles.offeringChoice} aria-current={selected?.id === offering.id ? 'true' : undefined} href={`${coursePageHref(slug, query, { offeringId: offering.id, sessionCursor: null, trainerCursor: null })}#course-offerings`}>
            <span className={styles.radio} aria-hidden="true" />
            <span><span className={styles.choiceTitle}>يبدأ <time dateTime={offering.starts_at}>{formatMakkahDate(offering.starts_at, true)}</time></span>
            <span className={styles.choiceMeta}>{modeLabel(offering)}، {priceLabel(offering.price_halalas)}</span></span>
          </Link>
        </li>)}</ul> : <p className={styles.resultCount}>{query.offeringCursor ? 'لا توجد مواعيد أخرى في هذه الصفحة.' : 'لا توجد مواعيد قادمة معلنة حاليًا. سيُعلن الموعد القادم هنا.'}</p>}
        {(query.offeringCursor || result.offerings_has_more) && <nav className={styles.pagination} aria-label="صفحات مواعيد الدورة">
          {query.offeringCursor && <Link className="button secondary" href={`${coursePageHref(slug, query, { offeringCursor: null, offeringId: null, sessionCursor: null, trainerCursor: null })}#course-offerings`}>أول المواعيد</Link>}
          {result.offerings_has_more && result.offerings_next_cursor && <Link className="button secondary" href={`${coursePageHref(slug, query, { offeringCursor: result.offerings_next_cursor, offeringId: null, sessionCursor: null, trainerCursor: null })}#course-offerings`}>مواعيد أخرى</Link>}
        </nav>}
        {selected && <><RegistrationAction offering={selected} now={now} /><OfferingDetails offering={selected} /></>}
        {needsInterest && <InterestForm courseId={course.id} slug={course.slug} returnTo={`/courses/${course.slug}`} signedIn={interests.signedIn}
          interested={interests.items.some((item) => item.course_id === course.id)} notice={interestNotice} />}
      </aside>
    </div>
  </main>;
}

