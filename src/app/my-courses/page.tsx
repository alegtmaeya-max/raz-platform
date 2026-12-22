import Link from 'next/link';
import { productModulesEnabled } from '@/lib/product/config';
import { requireLearner } from '@/lib/access/server';
import { formatMakkahDate } from '@/lib/catalog-data';
import { formatNumber } from '@/lib/format/plural';
import { certificateChecklist, continueHref, dayAndTime, remaining, type CardData, type Dashboard, type OtherEnrollment } from '@/lib/learner/dashboard';
import { WaitingCourses } from '@/components/learner/waiting-courses';
import { parseInterests } from '@/lib/learner/interest-data';
import { ConfirmButton } from '@/components/ui/confirm-dialog';
import { withdrawFromOffering } from '@/lib/learner/actions';
import { SessionCountdown } from '@/components/learner/session-countdown';
import { ProgressRows } from '@/components/learner/progress-rows';
import { signOut } from './sign-out';
import './my-courses.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'دوراتي' };

const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'بانتظار تأكيد التسجيل', tone: 'warning' },
  active: { label: 'التسجيل مؤكد', tone: 'success' },
  cancelled: { label: 'ملغي', tone: 'neutral' },
  completed: { label: 'مكتمل', tone: '' },
};

function phase(card: CardData, now: number) {
  if (card.ended) return 'انتهت الدورة';
  if (Date.parse(card.starts_at) <= now) return 'جارية الآن';
  return 'تبدأ قريبًا';
}

function Checklist({ card, product }: { card: CardData; product: boolean }) {
  const c = card.certificate;
  if (c.certificate_id) return <section className="learner-cert" aria-label="شهادتك">
    <h3>شهادتك</h3><p>صدرت شهادتك لهذه الدورة.</p>{product && <Link className="button" href={`/my-courses/certificates/${c.certificate_id}`}>عرض الشهادة</Link>}</section>;
  const items = certificateChecklist(card);
  const verdict = !c.offering_ended ? 'قيد الدراسة' : c.eligible ? 'مؤهل للشهادة' : 'غير مؤهل للشهادة';
  const tone = !c.offering_ended ? 'neutral' : c.eligible ? 'success' : 'warning';
  return <section className="learner-cert" aria-label="ما تبقّى لشهادتك">
    <h3>ما تبقّى لشهادتك <span className={`badge ${tone}`}>{verdict}</span></h3>
    <ul className="learner-checklist">{items.map(item => <li key={item.key} data-state={item.ok === null ? 'pending' : item.ok ? 'met' : 'unmet'}>
      <span className="learner-check-mark" aria-hidden="true">{item.ok === null ? '…' : item.ok ? '✓' : '✗'}</span>
      <span><span className="visually-hidden">{item.ok === null ? 'قيد الدراسة: ' : item.ok ? 'مستوفى: ' : 'غير مستوفى: '}</span>{item.text}</span></li>)}</ul>
    {c.offering_ended && !c.eligible && items.every(item => item.ok !== false) && <p className="hint">يراجع المركز بقية الشروط قبل إصدار الشهادة.</p>}
  </section>;
}

function Card({ card, now, product }: { card: CardData; now: number; product: boolean }) {
  const go = continueHref(card);
  return <article className="learner-card" aria-labelledby={`card-${card.enrollment_id}`}>
    <div className="learner-card-head"><h3 id={`card-${card.enrollment_id}`}>{card.course_title}</h3><span className="badge success">{phase(card, now)}</span></div>
    <p className="learner-dates">من <time dateTime={card.starts_at}>{formatMakkahDate(card.starts_at, true)}</time> إلى <time dateTime={card.ends_at}>{formatMakkahDate(card.ends_at)}</time></p>
    {product && <ProgressRows card={card} />}
    <div className="learner-actions">
      {go && <Link className="button" href={go.href}>تابع<span className="visually-hidden">: {go.label}</span></Link>}
      {product && <Link className="button secondary" href={`/my-courses/${card.offering_id}/learn`}>المحتوى والواجبات</Link>}
      <Link className="button secondary" href={`/my-courses/${card.offering_id}`}>تفاصيل الدورة والجلسات</Link>
      {!card.ended && !card.certificate.certificate_id && <ConfirmButton variant="ghost" label="الانسحاب من الدفعة" title="الانسحاب من الدفعة؟"
        lead={`ستنسحب من «${card.course_title}» ويتحرر مقعدك فورًا.`}
        effects={[Date.parse(card.starts_at) <= now ? 'يبقى حضورك وتسليماتك المحفوظة في سجلك، ولن تصدر لك شهادة عن هذه الدفعة.' : 'لم تبدأ الدفعة بعد، فلا يبقى لها أثر في سجلك سوى انسحابك منها.',
          'لا يمكنك العودة إلى هذه الدفعة بنفسك. تواصل مع المركز إن غيّرت رأيك.']}
        confirmLabel="تأكيد الانسحاب" action={withdrawFromOffering.bind(null, card.enrollment_id)} />}
    </div>
    {product && <Checklist card={card} product={product} />}
  </article>;
}

function Other({ item }: { item: OtherEnrollment }) {
  const status = STATUS[item.status] ?? { label: 'قيد المراجعة', tone: 'neutral' };
  const open = ['active', 'completed'].includes(item.status);
  return <article className="learner-card" aria-labelledby={`other-${item.id}`}>
    <div className="learner-card-head"><h3 id={`other-${item.id}`}>{item.course_title}</h3><span className={`badge ${status.tone}`}>{status.label}</span></div>
    <p className="learner-dates">من <time dateTime={item.starts_at}>{formatMakkahDate(item.starts_at, true)}</time> إلى <time dateTime={item.ends_at}>{formatMakkahDate(item.ends_at)}</time></p>
    {open && <div className="learner-actions"><Link className="button secondary" href={`/my-courses/${item.offering_id}`}>تفاصيل الدورة والجلسات</Link></div>}
  </article>;
}

export default async function MyCourses({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { db } = await requireLearner();
  const params = await searchParams;
  const [{ data, error }, waiting] = await Promise.all([db.rpc('learner_dashboard'), db.rpc('my_course_interests')]);
  const interests = waiting.error ? [] : parseInterests(waiting.data);
  const notice = typeof params.interest === 'string' ? params.interest : undefined;
  const board = data as Dashboard | null;
  if (error || !board || !Array.isArray(board.enrollments)) throw new Error('Could not load the learner dashboard');
  const now = Date.parse(board.now);
  const product = productModulesEnabled();
  const next = board.next_session;
  const empty = !board.enrollments.length && !board.other.length && !interests.length;
  return <main id="main" tabIndex={-1}>
    <section className="learner-hero"><div className="container learner-hero-inner">
      <div><span className="eyebrow">مساحة المتدرب</span><h1>دوراتي</h1><p>كل دوراتك وجلساتك وواجباتك وشهاداتك في مكان واحد.</p></div>
      <form action={signOut}><button className="button secondary">تسجيل الخروج</button></form>
    </div></section>
    <div className="container section learner-body">
      {next && <section className="learner-next" aria-labelledby="next-heading">
        <div>
          <span className="eyebrow">جلستك القادمة</span>
          <h2 id="next-heading">{next.course_title}</h2>
          <p className="learner-next-title">{next.title}</p>
          <p className="num"><time dateTime={next.starts_at}>{dayAndTime(next.starts_at)}</time></p>
          <p><SessionCountdown nowIso={board.now} opensAt={next.opens_at} startsAt={next.starts_at} endsAt={next.ends_at} /></p>
        </div>
        <div className="learner-next-actions">
          {next.url ? <a className="button" href={next.url} target="_blank" rel="noopener noreferrer">انضم<span className="visually-hidden"> إلى الجلسة (يفتح في نافذة جديدة)</span></a>
            : <p className="hint">{next.has_link ? 'يظهر زر الانضمام قبل بدء الجلسة بـ30 دقيقة.' : 'لم يضف المدرب رابط الاجتماع بعد.'}</p>}
          <Link className="button secondary" href={`/my-courses/${next.offering_id}/calendar?session=${next.session_id}`} prefetch={false}>أضف الجلسة إلى التقويم</Link>
          <Link className="learner-next-all" href={`/my-courses/${next.offering_id}/calendar`} prefetch={false}>كل جلسات الدورة (.ics)</Link>
        </div>
      </section>}
      {product && <nav className="learner-shortcuts" aria-label="اختصارات المتدرب">
        <Link href="/my-courses/certificates"><strong>شهاداتي</strong><span>اعرض شهاداتك واطبعها</span></Link>
        <Link href="/help"><strong>المساعدة</strong><span>تذاكر الدعم والمتابعة</span></Link>
        <Link href="/courses"><strong>دورات جديدة</strong><span>تصفح الدورات المتاحة</span></Link>
      </nav>}
      {board.enrollments.length > 0 && <section aria-labelledby="active-heading" className="learner-section"><h2 id="active-heading">دوراتي الحالية</h2>
        <div className="learner-grid">{board.enrollments.map(card => <Card key={card.enrollment_id} card={card} now={now} product={product} />)}</div></section>}
      {product && board.deadlines.length > 0 && <section aria-labelledby="deadlines-heading" className="learner-section"><h2 id="deadlines-heading">المواعيد النهائية</h2>
        <ul className="learner-deadlines">{board.deadlines.map(item => {
          const left = remaining(item.due_at, now);
          const href = item.kind === 'assignment' ? `/my-courses/${item.offering_id}/assignments/${item.id}` : `/my-courses/${item.offering_id}/learn`;
          return <li key={`${item.kind}-${item.id}`}>
            <div><Link href={href}><strong>{item.title}</strong></Link><span>{item.kind === 'assignment' ? 'واجب' : 'اختبار'} في {item.course_title}</span></div>
            <div className="learner-deadline-when"><span className={`badge ${left.tone}`}>{left.label}</span><time className="num" dateTime={item.due_at}>{formatMakkahDate(item.due_at, true)}</time></div>
          </li>;
        })}</ul></section>}
      {board.other.length > 0 && <section aria-labelledby="other-heading" className="learner-section"><h2 id="other-heading">{board.enrollments.length ? 'تسجيلات أخرى' : 'تسجيلاتي'}</h2>
        <div className="learner-grid">{board.other.map(item => <Other key={item.id} item={item} />)}</div></section>}
      <WaitingCourses items={interests} notice={notice} />
      {empty && <div className="empty"><h2>لا توجد دورات مسجلة بعد</h2><p>ستظهر دوراتك هنا بعد تأكيد تسجيلك.</p><Link className="button" href="/courses">استعرض الدورات</Link></div>}
    </div>
  </main>;
}
