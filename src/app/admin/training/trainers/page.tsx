import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { hasPermission } from '@/lib/access/types';
import { readTrainingWorkspace } from '@/lib/training/server';
import { ActiveBadge, TrainingHeading, EmptyTraining } from '@/components/training/display';

/** A trainer is a user with the «مدرب» role; this page lists them and sends every edit to the user page. */
export default async function TrainingTrainers({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [{ trainers, assignments }, filters, { context }] = await Promise.all([readTrainingWorkspace(), searchParams, requireStaff('training.manage')]);
  const canView = hasPermission(context, 'users.view'), canManage = hasPermission(context, 'users.manage');
  const q = (typeof filters.q === 'string' ? filters.q : '').trim().slice(0, 160);
  const visible = trainers.filter((trainer) => !q || `${trainer.display_name} ${trainer.specialty}`.toLocaleLowerCase('ar').includes(q.toLocaleLowerCase('ar')));
  const load = (id: string) => assignments.filter((assignment) => assignment.trainer_id === id && assignment.active).length;
  return <><TrainingHeading title="المدربون"
      description="المدرب هو مستخدم له دور «مدرب». أضفه أو عدّل نبذته وتخصصه من قسم المستخدمين، ثم أسنده إلى الدفعات من صفحة الدفعة."
      action={canManage ? { href: '/admin/users/new?role=trainer', label: 'إضافة مدرب' } : undefined} />
    <section className="training-section"><div className="training-section-heading"><h2>فريق التدريب</h2><span className="hint">{trainers.length.toLocaleString('ar-SA')} مدرب</span></div>
      <form className="workspace-toolbar" action="/admin/training/trainers"><div><label htmlFor="trainer-search">البحث بالاسم أو التخصص</label><input id="trainer-search" type="search" name="q" defaultValue={q} maxLength={160} /></div><button className="button secondary">بحث</button>{q && <Link href="/admin/training/trainers">مسح البحث</Link>}</form>
      {visible.length ? <div className="training-list">{visible.map((trainer) => <article className="panel" key={trainer.id}>
        <div className="training-section-heading"><div><h3>{canView ? <Link href={`/admin/users/${trainer.user_id}`}>{trainer.display_name}</Link> : trainer.display_name}</h3>{trainer.specialty && <p>{trainer.specialty}</p>}</div><ActiveBadge active={trainer.active} /></div>
        {trainer.bio && <p className="training-preserve">{trainer.bio}</p>}
        <p className="hint training-meta">{load(trainer.id).toLocaleString('ar-SA')} دفعة مسندة{canView && <> · <Link href={`/admin/users/${trainer.user_id}`}>فتح صفحة المستخدم لتعديل الملف</Link></>}</p>
      </article>)}</div> : <EmptyTraining title={q ? 'لا توجد نتائج مطابقة' : 'لا يوجد مدربون بعد'} description={q ? 'جرّب اسمًا أو تخصصًا آخر.' : 'أنشئ حسابًا بدور «مدرب» من قسم المستخدمين، وسيظهر هنا تلقائيًا.'} href={canManage && !q ? '/admin/users/new?role=trainer' : undefined} linkLabel="إضافة مدرب" />}
    </section>
  </>;
}
