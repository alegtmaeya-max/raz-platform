import Link from 'next/link';
import { count } from '@/lib/format/plural';
import { requireStaff } from '@/lib/access/server';
import { hasPermission } from '@/lib/access/types';
import { readTrainingWorkspace } from '@/lib/training/server';
import { ActiveBadge, TrainingHeading, EmptyTraining, makkahDate } from '@/components/training/display';
import { ReviewControls } from './review-controls';
import './review.css';
import { SectionTabs } from '@/components/ui/section-tabs';
import { trainerViewLinks } from '@/lib/access/navigation';

/** A trainer is a user with the «مدرب» role; this page lists them and sends every edit to the user page. */
type Queue = { total: number; rows: Array<{ id: string; user_id: string; full_name: string | null; submitted_at: string;
  current: { display_name: string; specialty: string; bio: string }; proposed: { display_name: string; specialty: string; bio: string } }>; next: { submitted_at: string; id: string } | null };
const FIELDS = [['display_name', 'الاسم المعروض'], ['specialty', 'التخصص'], ['bio', 'النبذة']] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function TrainingTrainers({ searchParams }: { searchParams: Promise<{ q?: string; after_at?: string; after_id?: string }> }) {
  const [{ trainers, assignments }, filters, { context, db }] = await Promise.all([readTrainingWorkspace(), searchParams, requireStaff('training.manage')]);
  const afterAt = typeof filters.after_at === 'string' && !Number.isNaN(Date.parse(filters.after_at)) ? filters.after_at : null;
  const afterId = typeof filters.after_id === 'string' && UUID.test(filters.after_id) ? filters.after_id : null;
  const cursor = afterAt && afterId ? { after_submitted_at: afterAt, after_id: afterId } : {};
  const { data: queueData, error: queueError } = await db.rpc('trainer_profile_queue', { ...cursor, page_size: 10 });
  const queue = queueError ? null : queueData as unknown as Queue | null;
  const canView = hasPermission(context, 'users.view'), canManage = hasPermission(context, 'users.manage');
  const q = (typeof filters.q === 'string' ? filters.q : '').trim().slice(0, 160);
  const visible = trainers.filter((trainer) => !q || `${trainer.display_name} ${trainer.specialty}`.toLocaleLowerCase('ar').includes(q.toLocaleLowerCase('ar')));
  const load = (id: string) => assignments.filter((assignment) => assignment.trainer_id === id && assignment.active).length;
  return <><TrainingHeading title="المدربون"
      description="المدرب هو مستخدم له دور «مدرب». أضفه أو عدّل نبذته وتخصصه من قسم المستخدمين، ثم أسنده إلى الدفعات من صفحة الدفعة."
      action={canManage ? { href: '/admin/users/new?role=trainer', label: 'إضافة مدرب' } : undefined} />
    <SectionTabs label="المدربون" tabs={trainerViewLinks(context)} current="/admin/training/trainers" />
    <section className="training-section review-section" aria-labelledby="trainer-review-heading"><div className="training-section-heading"><h2 id="trainer-review-heading">طلبات تعديل ملفات المدربين{queue && queue.total > 0 && <span className="review-count"> ({queue.total.toLocaleString('ar-SA-u-nu-latn')})</span>}</h2></div>
      {!queue ? <p className="hint">تعذر تحميل الطلبات الآن. أعد تحميل الصفحة بعد قليل.</p>
        : queue.rows.length ? <><p className="hint">لا يتغير ما يراه المتدربون إلا بعد اعتماد الطلب.</p><div className="training-list">{queue.rows.map((row) => <article className="panel review-card" key={row.id}>
          <div className="training-section-heading"><h3>{canView ? <Link href={`/admin/users/${row.user_id}`}>{row.full_name || row.current.display_name}</Link> : row.full_name || row.current.display_name}</h3><span className="hint">أُرسل {makkahDate(row.submitted_at)}</span></div>
          <dl className="review-diff">{FIELDS.map(([key, label]) => { const before = row.current[key], after = row.proposed[key], changed = before !== after;
            return <div key={key} className={changed ? 'is-changed' : undefined}><dt>{label}{changed ? <span className="review-changed">، تغيّر</span> : <span className="hint">، دون تغيير</span>}</dt>
              <dd><div><small>المعتمد حاليًا</small><p className="training-preserve">{before || '—'}</p></div>{changed && <div><small>المقترح</small><p className="training-preserve">{after || '—'}</p></div>}</dd></div>; })}</dl>
          <ReviewControls revisionId={row.id} /></article>)}</div>
          {queue.next && <p><Link className="button secondary" href={`/admin/training/trainers?after_at=${encodeURIComponent(queue.next.submitted_at)}&after_id=${queue.next.id}`}>عرض المزيد من الطلبات</Link></p>}</>
        : <p className="hint">لا توجد طلبات بانتظار الاعتماد.</p>}
    </section>
    <section className="training-section"><div className="training-section-heading"><h2>فريق التدريب</h2><span className="hint">{count(trainers.length, 'trainer')}</span></div>
      <form className="workspace-toolbar" action="/admin/training/trainers"><div><label htmlFor="trainer-search">البحث بالاسم أو التخصص</label><input id="trainer-search" type="search" name="q" defaultValue={q} maxLength={160} /></div><button className="button secondary">بحث</button>{q && <Link href="/admin/training/trainers">مسح البحث</Link>}</form>
      {visible.length ? <div className="training-list">{visible.map((trainer) => <article className="panel" key={trainer.id}>
        <div className="training-section-heading"><div><h3>{canView ? <Link href={`/admin/users/${trainer.user_id}`}>{trainer.display_name}</Link> : trainer.display_name}</h3>{trainer.specialty && <p>{trainer.specialty}</p>}</div><ActiveBadge active={trainer.active} /></div>
        {trainer.bio && <p className="training-preserve">{trainer.bio}</p>}
        <p className="hint training-meta">{count(load(trainer.id), 'offering')} مسندة{canView && <>، <Link href={`/admin/users/${trainer.user_id}`}>فتح صفحة المستخدم لتعديل الملف</Link></>}</p>
      </article>)}</div> : <EmptyTraining title={q ? 'لا توجد نتائج مطابقة' : 'لا يوجد مدربون بعد'} description={q ? 'جرّب اسمًا أو تخصصًا آخر.' : 'أنشئ حسابًا بدور «مدرب» من قسم المستخدمين، وسيظهر هنا تلقائيًا.'} href={canManage && !q ? '/admin/users/new?role=trainer' : undefined} linkLabel="إضافة مدرب" />}
    </section>
  </>;
}
