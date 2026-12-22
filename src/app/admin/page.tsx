import Link from 'next/link';
import type { ReactNode } from 'react';
import { count } from '@/lib/format/plural';
import { requireStaff } from '@/lib/access/server';
import { hasPermission, roleLabel } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { makkahDate } from '@/components/training/display';
import { ButtonLink } from '@/components/ui/button';
import { WeeklyChart } from '@/components/home/weekly-chart';
import { dayBucket, deltaOf, digits, percentText, type Delta, type WorkspaceMetrics } from '@/lib/home/metrics';
import './home.css';
export const dynamic = 'force-dynamic';

const n = digits;
const dateFormat = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', ...options });
function greeting(now: Date) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', hour: 'numeric', hourCycle: 'h23' }).format(now));
  return hour < 12 ? 'صباح الخير' : 'مساء الخير';
}
const today = (now: Date) => dateFormat({ weekday: 'long', day: 'numeric', month: 'long' }).format(now);
const dayName = (value: string) => dateFormat({ weekday: 'long' }).format(new Date(value));
const time = (value: string) => dateFormat({ hour: 'numeric', minute: '2-digit' }).format(new Date(value));
const since = (value: string | null) => (value ? `أقدمها منذ ${makkahDate(value)}` : '');

function Stat({ label, value, sub, delta, href }: { label: string; value: string; sub?: string; delta?: Delta; href?: string }) {
  const body = <>
    <span className="home-stat-label">{label}</span>
    <strong className="home-stat-value">{value}</strong>
    {delta && <span className={`home-delta ${delta.direction}`}>{delta.text}</span>}
    {sub && <span className="home-stat-sub">{sub}</span>}
  </>;
  return <li>{href ? <Link href={href} className="home-stat">{body}</Link> : <div className="home-stat">{body}</div>}</li>;
}

/** One kind of thing that needs attention: a count, a line of context and either a page that already lists it or an in-place list. */
function Group({ title, total, hint, href, cta, tone, children, more }: { title: string; total: number; hint?: string; href?: string; cta?: string; tone: 'urgent' | 'warning' | 'success' | 'info'; children?: ReactNode; more?: string }) {
  const head = <><span className={`home-count tone-${tone}`} aria-hidden="true">{n(total)}</span>
    <span className="home-group-text"><strong>{title}<span className="visually-hidden">: {n(total)}</span></strong>{hint && <small>{hint}</small>}</span></>;
  if (href) return <li className="home-group"><div className="home-group-row">{head}<ButtonLink variant="secondary" size="sm" href={href}>{cta ?? 'مراجعة الكل'}</ButtonLink></div></li>;
  return <li className="home-group"><details><summary className="home-group-row">{head}<span className="home-group-toggle">مراجعة الكل</span></summary>
    <ul className="home-group-items">{children}</ul>{more && <p className="hint">{more}</p>}</details></li>;
}

export default async function WorkspaceHome() {
  const { db, context } = await requireStaff();
  const metrics = await db.rpc('workspace_metrics').then(({ data, error }) => (error || !data ? null : data as WorkspaceMetrics), () => null);
  const product = productModulesEnabled();
  const trainingAdmin = hasPermission(context, 'training.manage');
  const can = (key: Parameters<typeof hasPermission>[1]) => hasPermission(context, key);
  const now = metrics ? new Date(metrics.now) : new Date();
  const offeringHref = (id: string, tab: string) => trainingAdmin ? `/admin/training/offerings/${id}?tab=${tab}` : `/trainer/learning/${id}`;

  const reg = metrics?.registrations ?? null;
  const attention = metrics?.attention ?? null;
  const alerts = metrics?.alerts ?? null;
  const certificates = metrics?.certificates_issued ?? null;
  const trainerBlock = metrics?.trainer ?? null;
  const showTrainer = Boolean(trainerBlock && (trainerBlock.assigned > 0 || !reg));

  const grading = attention?.grading ?? [];
  const gradingTotal = attention?.grading_total ?? grading.reduce((sum, item) => sum + item.pending, 0);
  const oldestGrading = grading.length ? grading.map(item => item.oldest).sort()[0] : null;
  const sessions = attention?.sessions ?? [];
  const sessionsTotal = attention?.sessions_total ?? sessions.length;
  const undelivered = attention?.undelivered ?? [];
  const undeliveredTotal = attention?.undelivered_total ?? undelivered.length;
  const readyCertificates = attention?.certificates ?? [];
  const readyTotal = attention?.certificates_total ?? readyCertificates.reduce((sum, item) => sum + item.ready, 0);
  const profiles = attention?.trainer_profiles ?? 0;
  const drafts = metrics?.training?.draft_count ?? 0;
  const lowFill = alerts?.low_fill ?? [], incomplete = alerts?.incomplete ?? [], startingOpen = alerts?.starting_open ?? [];

  const cards: ReactNode[] = [];
  if (reg) {
    cards.push(<Stat key="active" label="المتدربون النشطون" value={n(reg.active_learners.value)} sub={`${n(reg.active_learners.new_this_week)} جدد هذا الأسبوع`} href="/admin/learners" />);
    cards.push(<Stat key="week" label="التسجيلات هذا الأسبوع" value={n(reg.registrations.this_week)} delta={deltaOf(reg.registrations.this_week, reg.registrations.previous_week, 'الأسبوع السابق')} href="/admin/enrollments" />);
    cards.push(<Stat key="open" label="دفعات مفتوحة للتسجيل" value={n(reg.seats.open)} sub={`${n(reg.seats.closing_72h)} تغلق خلال 72 ساعة`} href="/admin/enrollments?quick=open" />);
    cards.push(<Stat key="seats" label="الإشغال المرجّح" value={percentText(reg.seats.percent)} sub={reg.seats.capacity > 0 ? `${n(reg.seats.occupied)} من ${count(reg.seats.capacity, 'seat')}` : 'لا مقاعد في دفعات جارية أو قادمة'} href="/admin/enrollments" />);
  }
  if (metrics?.sessions_today) cards.push(<Stat key="today" label="جلسات اليوم" value={n(metrics.sessions_today.count)} sub={metrics.sessions_today.next_at ? `التالية الساعة ${time(metrics.sessions_today.next_at)}` : metrics.sessions_today.count ? 'انتهت جلسات اليوم' : 'لا جلسات اليوم'} href="#schedule" />);
  if (attention && can('learning.manage')) cards.push(<Stat key="grading" label="واجبات بانتظار التصحيح" value={n(gradingTotal)} sub={gradingTotal ? `${since(oldestGrading)}، في ${count(attention.grading_offerings ?? grading.length, 'offering')}` : 'لا واجبات معلّقة'} href="#attention" />);
  if (attention?.support && can('support.reply') && product) cards.push(<Stat key="support" label="رسائل بانتظار الرد" value={n(attention.support.waiting)} sub={attention.support.waiting ? since(attention.support.oldest) : 'لا رسائل معلّقة'} href="/admin/support" />);
  if (certificates) cards.push(<Stat key="certificates" label="شهادات صدرت" value={n(certificates.this_period)} sub="آخر 30 يومًا" delta={deltaOf(certificates.this_period, certificates.previous_period, '30 يومًا السابقة')} href="/admin/certificates" />);
  if (reg) cards.push(<Stat key="completion" label="نسبة الإتمام" value={percentText(reg.completion.percent)}
    delta={deltaOf(reg.completion.percent, reg.completion.previous_percent, '30 يومًا السابقة', 'نقطة')}
    sub={reg.completion.evaluated ? `صدرت شهادات لـ ${n(reg.completion.issued)} منهم، من دفعات انتهت في آخر 30 يومًا${reg.completion.truncated ? `، محسوبة على أحدث ${n(reg.completion.evaluated)} تسجيل` : ''}` : 'لا دفعات انتهت في آخر 30 يومًا'} />);

  const hasAttention = undeliveredTotal + gradingTotal + readyTotal + profiles + drafts + lowFill.length + incomplete.length + startingOpen.length > 0 && Boolean(attention || alerts || metrics?.training);
  // The panel belongs to the people who can act on it; a trainer-only account sees its own waiting work in the trainer block instead.
  const attentionVisible = can('registrations.manage') || can('learning.manage') || can('certificates.issue') || can('training.manage');
  const groups: ReactNode[] = [];
  if (can('learning.manage') && undeliveredTotal > 0) groups.push(<Group key="undelivered" tone="urgent" title="جلسات لم يكتمل تسجيل بدئها أو إنهائها" total={undeliveredTotal} hint="الدليل على تنفيذ الجلسة ناقص"
    more={undeliveredTotal > undelivered.length ? `يظهر أحدث ${n(undelivered.length)} من ${n(undeliveredTotal)}` : undefined}>
    {undelivered.map(item => <li key={item.id}><Link href={offeringHref(item.offering_id, 'learners')}>{item.title}</Link><small>{item.course_title}، {item.problem === 'not_started' ? 'لم يُسجَّل بدؤها' : 'بدأت ولم يُسجَّل إنهاؤها'}، {makkahDate(item.starts_at)}{item.trainers ? `، ${item.trainers}` : ''}</small></li>)}</Group>);
  if (can('learning.manage') && gradingTotal > 0) groups.push(<Group key="grading" tone="urgent" title="واجبات بانتظار التصحيح" total={gradingTotal} hint={`في ${count(attention?.grading_offerings ?? grading.length, 'offering')}، ${since(oldestGrading)}`}
    more={(attention?.grading_offerings ?? grading.length) > grading.length ? `تظهر أقدم ${n(grading.length)} دفعات` : undefined}>
    {grading.map(item => <li key={item.offering_id}><Link href={offeringHref(item.offering_id, 'content')}>{item.course_title}</Link><small>{n(item.pending)} بانتظار التصحيح، {since(item.oldest)}</small></li>)}</Group>);
  if (can('certificates.issue') && readyTotal > 0) groups.push(<Group key="ready" tone="success" title="شهادات جاهزة للإصدار" total={readyTotal} hint="انتهت الدورة وحقق المتدربون متطلبات الإتمام"
    more={readyCertificates.reduce((sum, item) => sum + item.ready, 0) < readyTotal ? `تظهر أول ${n(readyCertificates.length)} دفعات` : undefined}>
    {readyCertificates.map(item => <li key={item.offering_id}><Link href={`/admin/training/offerings/${item.offering_id}?tab=certificates`}>{item.course_title}</Link><small>{count(item.ready, 'certificate')} جاهزة، انتهت {makkahDate(item.ends_at)}</small></li>)}</Group>);
  if (can('training.manage') && profiles > 0) groups.push(<Group key="profiles" tone="warning" title={profiles === 1 ? 'طلب تعديل ملف مدرب بانتظار الاعتماد' : 'طلبات تعديل ملفات مدربين بانتظار الاعتماد'} total={profiles} hint="لا يتغير ما يراه المتدربون إلا بعد اعتمادك" href="/admin/training/trainers" cta="مراجعة الكل" />);
  if (can('training.manage') && drafts > 0) groups.push(<Group key="drafts" tone="warning" title={drafts === 1 ? 'دورة لم تُنشر بعد' : 'دورات لم تُنشر بعد'} total={drafts} hint="أكمل خطواتها لتظهر للمتدربين" href="/admin/training/courses?status=draft" cta="مراجعة الكل" />);
  if (lowFill.length) groups.push(<Group key="low" tone="warning" title="دفعات تغلق خلال 48 ساعة وإشغالها أقل من 50%" total={lowFill.length}>
    {lowFill.map(item => <li key={item.offering_id}><Link href={`/admin/training/offerings/${item.offering_id}`}>{item.course_title}</Link><small>{n(item.occupied)} من {count(item.capacity, 'seat')}، يغلق {makkahDate(item.closes_at)}</small></li>)}</Group>);
  if (incomplete.length) groups.push(<Group key="incomplete" tone="warning" title="دفعات منشورة تنقصها بيانات" total={incomplete.length}>
    {incomplete.map(item => <li key={item.offering_id}><Link href={`/admin/training/offerings/${item.offering_id}`}>{item.course_title}</Link><small>{[item.no_trainer && 'بلا مدرب', item.no_sessions && 'بلا جلسات'].filter(Boolean).join('، ')}، تبدأ {makkahDate(item.starts_at)}</small></li>)}</Group>);
  if (startingOpen.length) groups.push(<Group key="starting" tone="info" title="دفعات تبدأ خلال 48 ساعة والتسجيل فيها مفتوح" total={startingOpen.length}>
    {startingOpen.map(item => <li key={item.offering_id}><Link href={`/admin/training/offerings/${item.offering_id}`}>{item.course_title}</Link><small>{n(item.occupied)} من {count(item.capacity, 'seat')}، تبدأ {makkahDate(item.starts_at)}</small></li>)}</Group>);

  const buckets = { today: [] as typeof sessions, tomorrow: [] as typeof sessions, later: [] as typeof sessions };
  for (const session of sessions) buckets[dayBucket(session.starts_at, now)].push(session);
  const nextOfferings = metrics?.training?.next_offerings ?? [];
  const scheduleBuckets: Array<[string, typeof sessions]> = [['اليوم', buckets.today], ['غدًا', buckets.tomorrow], ['بقية الأسبوع', buckets.later]];

  const actions = [
    ...(trainingAdmin ? [{ href: '/admin/training/courses/new', title: 'إضافة دورة جديدة', hint: 'خطوات موجّهة حتى النشر' }, { href: '/admin/training/courses', title: 'إضافة موعد لدورة', hint: 'اختر الدورة ثم أضف الموعد' }] : []),
    ...(sessions.length ? [{ href: offeringHref(sessions[0].offering_id, 'learners'), title: 'تسجيل الحضور', hint: `${sessions[0].course_title}` }] : can('trainer.portal') && !trainingAdmin ? [{ href: '/trainer', title: 'دفعاتي كمدرب', hint: 'الحضور والتصحيح' }] : []),
    ...(can('support.reply') && product ? [{ href: '/admin/support', title: 'رسائل المتدربين', hint: 'الرد على الاستفسارات' }] : []),
    ...(can('users.view') ? [{ href: '/admin/users', title: 'المستخدمون', hint: 'الحسابات والأدوار وكلمات المرور' }] : []),
  ].slice(0, 3);

  return <div className="home">
    <div className="home-heading">
      <div><h1>اليوم</h1><p>مساحة عملك، {today(now)}، بتوقيت مكة المكرمة. {greeting(now)}، {context.roles.map(role => roleLabel(context, role)).join('، ')}</p></div>
      <div className="home-head-actions">
        {can('audit.view') && <ButtonLink variant="secondary" href="/admin/audit">سجل الإجراءات</ButtonLink>}
        {actions.map((action, index) => <ButtonLink key={action.title} variant={index === 0 ? 'primary' : 'secondary'} href={action.href}>{action.title}</ButtonLink>)}
      </div>
    </div>

    {!metrics && <section className="panel home-clear" role="status"><strong>يتعذر تحميل مؤشرات المساحة حاليًا</strong><p>يمكنك متابعة العمل من الأقسام في القائمة، وتُعرض المؤشرات تلقائيًا عند عودتها.</p></section>}

    {cards.length > 0 && <section aria-labelledby="stats-heading"><h2 id="stats-heading" className="visually-hidden">المؤشرات</h2><ul className="home-stats-grid">{cards}</ul></section>}

    <div className="home-cols">
      <div className="home-main">
    {metrics && (sessions.length > 0 || nextOfferings.length > 0 || cards.length > 0) && <section className="panel home-schedule" id="schedule" aria-labelledby="schedule-heading">
      <div className="home-section-heading"><h2 id="schedule-heading">الجدول القادم</h2><span className="hint">بتوقيت مكة</span></div>
      {sessions.length ? scheduleBuckets.filter(([, list]) => list.length).map(([label, list]) => <div key={label} className="home-day-block"><h3>{label}</h3>
        <ol>{list.map(session => <li key={session.id}><span className="home-day"><strong>{label === 'بقية الأسبوع' ? dayName(session.starts_at) : time(session.starts_at)}</strong>{label === 'بقية الأسبوع' && <small>{time(session.starts_at)}</small>}</span>
          <div><Link href={offeringHref(session.offering_id, 'learners')}>{session.title}</Link><small>{session.course_title}، {count(session.learners, 'learner')}</small></div></li>)}</ol></div>)
        : <p className="hint">لا توجد جلسات في الأيام السبعة القادمة.</p>}
      {sessionsTotal > sessions.length && <p className="hint">وهناك {count(sessionsTotal - sessions.length, 'session')} أخرى خلال الأيام السبعة.</p>}
      {nextOfferings.length > 0 && <div className="home-day-block"><h3>الدفعات الجارية والقادمة</h3>
        <ul className="home-offerings">{nextOfferings.map(offering => <li key={offering.id}><Link href={`/admin/training/offerings/${offering.id}`}>{offering.course_title}</Link><span className="hint">يبدأ {makkahDate(offering.starts_at)}</span></li>)}</ul>
        <Link href="/admin/training/courses">كل الدورات ←</Link></div>}
    </section>}
    {reg && <section className="panel" aria-labelledby="chart-heading"><h2 id="chart-heading">حركة التسجيل</h2><WeeklyChart weeks={reg.weekly} /></section>}


    {showTrainer && trainerBlock && <section className="panel" aria-labelledby="trainer-heading">
      <div className="home-section-heading"><h2 id="trainer-heading">مساحة المدرب</h2><Link className="button ghost compact" href="/trainer">بوابة المدرب ←</Link></div>
      <ul className="home-stats-grid compact">
        <Stat label="دفعاتي الجارية" value={n(trainerBlock.running)} sub={`من ${count(trainerBlock.assigned, 'offering')} مسندة إليك`} href="/trainer" />
        <Stat label="جلساتي القادمة" value={n(trainerBlock.sessions_7d)} sub="خلال 7 أيام" />
        <Stat label="واجبات بانتظار تصحيحي" value={n(trainerBlock.grading.count)} sub={trainerBlock.grading.count ? since(trainerBlock.grading.oldest) : 'لا واجبات معلّقة'} href="/trainer" />
        <Stat label="متوسط حضور متدربيّ" value={percentText(trainerBlock.attendance_percent)} sub={trainerBlock.attendance_percent == null ? 'لا جلسات منفّذة بعد' : 'في الدفعات التي بدأت'} />
      </ul></section>}

      </div>
      <aside className="home-aside">
    {metrics && attentionVisible && <section className="panel home-todo" id="attention" aria-labelledby="todo-heading">
      <h2 id="todo-heading">يحتاج انتباهك</h2>
      {hasAttention && groups.length ? <ul className="home-groups">{groups}</ul> : <div className="home-clear"><strong>لا توجد مهام عاجلة الآن</strong><p>ستظهر هنا الواجبات التي تحتاج تصحيحًا والشهادات الجاهزة والتنبيهات على الدفعات.</p></div>}
    </section>}

      </aside>
    </div>
  </div>;
}
