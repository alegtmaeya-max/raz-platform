import Link from 'next/link';
import { count } from '@/lib/format/plural';
import { requireStaff } from '@/lib/access/server';
import { hasPermission, roleLabel } from '@/lib/access/types';
import { productModulesEnabled } from '@/lib/product/config';
import { readTrainingOverview } from '@/lib/training/server';
import { makkahDate } from '@/components/training/display';
import './home.css';
export const dynamic = 'force-dynamic';

type Attention = {
  grading: Array<{ offering_id: string; course_title: string; pending: number; oldest: string }>;
  certificates: Array<{ offering_id: string; course_title: string; ends_at: string; ready: number }>;
  sessions: Array<{ id: string; title: string; starts_at: string; ends_at: string; offering_id: string; course_title: string; learners: number }>;
  support: { waiting: number; oldest: string | null } | null;
  undelivered?: Array<{ id: string; title: string; starts_at: string; ends_at: string; offering_id: string; course_title: string; problem: 'not_started' | 'not_ended'; trainers: string }>;
  trainer_profiles?: number;
};
type Todo = { key: string; count: number; title: string; hint: string; href: string; cta: string; tone: 'warning' | 'info' | 'success' | 'urgent' };

const n = (value: number) => value.toLocaleString('ar-SA');

function greeting(now: Date) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', hour: 'numeric', hourCycle: 'h23' }).format(now));
  return hour < 12 ? 'صباح الخير' : 'مساء الخير';
}
function today(now: Date) {
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-arab', { timeZone: 'Asia/Riyadh', weekday: 'long', day: 'numeric', month: 'long' }).format(now);
}
function sessionDay(value: string, now: Date) {
  const key = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(date);
  if (key(new Date(value)) === key(now)) return 'اليوم';
  if (key(new Date(value)) === key(new Date(now.getTime() + 86_400_000))) return 'غدًا';
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-arab', { timeZone: 'Asia/Riyadh', weekday: 'long' }).format(new Date(value));
}
function sessionTime(value: string) {
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-arab', { timeZone: 'Asia/Riyadh', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}

export default async function WorkspaceHome() {
  const { db, context } = await requireStaff();
  const roles = context.roles;
  const trainingAdmin = hasPermission(context, 'training.manage');
  const trainer = hasPermission(context, 'trainer.portal');
  const product = productModulesEnabled();
  const [overview, attentionResult] = await Promise.all([
    trainingAdmin ? readTrainingOverview() : Promise.resolve(null),
    // The summary is optional: an older database without it still renders the page.
    db.rpc('staff_attention').then(({ data, error }) => (error || !data ? null : data as Attention), () => null),
  ]);
  const attention = attentionResult;
  const offeringHref = (id: string, tab: string) => trainingAdmin ? `/admin/training/offerings/${id}?tab=${tab}` : `/trainer/learning/${id}`;
  const now = new Date();

  const todos: Todo[] = [];
  for (const item of attention?.grading ?? []) todos.push({ key: `g-${item.offering_id}`, count: item.pending, tone: 'urgent', title: item.pending === 1 ? 'واجب بانتظار التصحيح' : 'واجبات بانتظار التصحيح', hint: `${item.course_title}، أقدمها سُلّم ${makkahDate(item.oldest)}`, href: offeringHref(item.offering_id, 'content'), cta: 'ابدأ التصحيح' });
  for (const item of attention?.certificates ?? []) todos.push({ key: `c-${item.offering_id}`, count: item.ready, tone: 'success', title: 'شهادات جاهزة للإصدار', hint: `${item.course_title}، انتهت الدورة وحقق المتدربون متطلبات الإتمام`, href: `/admin/training/offerings/${item.offering_id}?tab=certificates`, cta: 'أصدر الشهادات' });
  // Sessions whose time passed with no start recorded (or a start never ended): the proof of delivery is missing.
  for (const item of attention?.undelivered ?? []) todos.push({ key: `d-${item.id}`, count: 1, tone: 'urgent', title: item.problem === 'not_started' ? 'جلسة انتهى وقتها دون تسجيل بدء' : 'جلسة بدأت ولم يُسجَّل إنهاؤها',
    hint: `${item.course_title}، ${item.title}، ${makkahDate(item.starts_at)}${item.trainers ? `، ${item.trainers}` : ''}`, href: offeringHref(item.offering_id, 'learners'), cta: 'مراجعة' });
  if (attention?.support && attention.support.waiting > 0) todos.push({ key: 'support', count: attention.support.waiting, tone: 'info', title: 'رسائل متدربين بانتظار الرد', hint: attention.support.oldest ? `أقدمها منذ ${makkahDate(attention.support.oldest)}` : 'في صندوق رسائل المتدربين', href: '/admin/support', cta: 'افتح الرسائل' });
  if (typeof attention?.trainer_profiles === 'number' && attention.trainer_profiles > 0) todos.push({ key: 'trainer-profiles', count: attention.trainer_profiles, tone: 'warning', title: attention.trainer_profiles === 1 ? 'طلب تعديل ملف مدرب بانتظار الاعتماد' : 'طلبات تعديل ملفات مدربين بانتظار الاعتماد', hint: 'لا يتغير ما يراه المتدربون إلا بعد اعتمادك', href: '/admin/training/trainers', cta: 'راجع الطلبات' });
  if (overview && overview.draft_count > 0) todos.push({ key: 'drafts', count: overview.draft_count, tone: 'warning', title: overview.draft_count === 1 ? 'دورة لم تُنشر بعد' : 'دورات لم تُنشر بعد', hint: 'أكمل خطواتها لتظهر للمتدربين', href: '/admin/training/courses?status=draft', cta: 'أكمل التجهيز' });

  const sessions = attention?.sessions ?? [];
  const actions = [
    ...(trainingAdmin ? [{ href: '/admin/training/courses/new', title: 'إضافة دورة جديدة', hint: 'خطوات موجّهة حتى النشر' }] : []),
    ...(trainingAdmin ? [{ href: '/admin/training/courses', title: 'إضافة موعد لدورة', hint: 'اختر الدورة ثم أضف الموعد' }] : []),
    ...(sessions.length ? [{ href: offeringHref(sessions[0].offering_id, 'learners'), title: 'تسجيل الحضور', hint: `${sessions[0].course_title}، ${sessionDay(sessions[0].starts_at, now)}` }] : trainer && !trainingAdmin ? [{ href: '/trainer', title: 'دفعاتي كمدرب', hint: 'الحضور والتصحيح' }] : []),
    ...(hasPermission(context, 'support.reply') && product ? [{ href: '/admin/support', title: 'رسائل المتدربين', hint: 'الرد على الاستفسارات' }] : []),
    ...(hasPermission(context, 'users.view') ? [{ href: '/admin/users', title: 'المستخدمون', hint: 'الحسابات والأدوار وكلمات المرور' }] : []),
  ].slice(0, 3);

  return <div className="home">
    <div className="home-heading">
      <div><span className="eyebrow">مساحة عملك، {today(now)}</span><h1>{greeting(now)}</h1><p>{roles.map(role => roleLabel(context, role)).join('، ')}</p></div>
    </div>

    {actions.length > 0 && <nav className="home-actions" aria-label="إجراءات سريعة">{actions.map(action => <Link key={action.title} href={action.href}>
      <span className="home-action-icon" aria-hidden="true">＋</span><span><strong>{action.title}</strong><small>{action.hint}</small></span>
    </Link>)}</nav>}

    <div className="home-columns">
      <section className="panel home-todo" aria-labelledby="todo-heading">
        <h2 id="todo-heading">يحتاج انتباهك</h2>
        {todos.length ? <ul>{todos.map(todo => <li key={todo.key}>
          <span className={`home-count tone-${todo.tone}`} aria-hidden="true">{n(todo.count)}</span>
          <div><strong>{todo.title}<span className="visually-hidden">: {n(todo.count)}</span></strong><p>{todo.hint}</p></div>
          <Link className="button secondary" href={todo.href}>{todo.cta}</Link>
        </li>)}</ul> : <div className="home-clear"><strong>لا توجد مهام عاجلة الآن</strong><p>{attention ? 'ستظهر هنا الواجبات التي تحتاج تصحيحًا والشهادات الجاهزة ورسائل المتدربين.' : 'يتعذر تحميل ملخص المهام حاليًا. يمكنك متابعة العمل من الأقسام في القائمة.'}</p></div>}
      </section>

      <section className="panel home-week" aria-labelledby="week-heading">
        <div className="home-week-heading"><h2 id="week-heading">جلسات الأيام السبعة القادمة</h2><span className="hint">بتوقيت مكة</span></div>
        {sessions.length ? <ol>{sessions.map(session => <li key={session.id}>
          <span className="home-day"><strong>{sessionDay(session.starts_at, now)}</strong><small>{sessionTime(session.starts_at)}</small></span>
          <div><Link href={offeringHref(session.offering_id, 'learners')}>{session.title}</Link><small>{session.course_title}، {count(session.learners, 'learner')}</small></div>
        </li>)}</ol> : <p className="hint">لا توجد جلسات في الأيام السبعة القادمة.</p>}
        {overview && <dl className="home-stats">
          <div><dt>الدورات</dt><dd>{n(overview.course_count)}</dd></div>
          <div><dt>مواعيد متاحة للتسجيل</dt><dd>{n(overview.published_offering_count)}</dd></div>
        </dl>}
      </section>
    </div>

    {overview && overview.next_offerings.length > 0 && <section className="panel home-offerings" aria-labelledby="offerings-heading">
      <div className="home-week-heading"><h2 id="offerings-heading">المواعيد القادمة والجارية</h2><Link href="/admin/training/courses">كل الدورات ←</Link></div>
      <ul>{overview.next_offerings.map(offering => <li key={offering.id}><Link href={`/admin/training/offerings/${offering.id}`}>{offering.course_title}</Link><span className="hint">يبدأ {makkahDate(offering.starts_at)}</span></li>)}</ul>
    </section>}
  </div>;
}
