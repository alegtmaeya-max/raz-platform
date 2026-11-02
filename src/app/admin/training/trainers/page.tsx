import Link from 'next/link';
import { readTrainingWorkspace } from '@/lib/training/server';
import { TrainerForm } from '@/components/training/entity-forms';
import { ActiveBadge, TrainingHeading, EmptyTraining } from '@/components/training/display';

export default async function TrainingTrainers({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [{ trainers, trainer_accounts: accounts, assignments, offerings }, filters] = await Promise.all([readTrainingWorkspace(), searchParams]);
  const q = (typeof filters.q === 'string' ? filters.q : '').trim().slice(0, 160);
  const visible = trainers.filter((trainer) => !q || `${trainer.display_name} ${trainer.specialty}`.toLocaleLowerCase('ar').includes(q.toLocaleLowerCase('ar')));
  return <><TrainingHeading title="المدربون" description="أنشئ ملفات المدربين للعرض، واربط حساباتهم لمنحهم الوصول إلى الدفعات المسندة." />
    <details className="panel training-create" id="new-trainer" open={!trainers.length}><summary>إضافة مدرب</summary><TrainerForm accounts={accounts} trainers={trainers} /></details>
    <section className="training-section"><div className="training-section-heading"><h2>فريق التدريب</h2><span className="hint">{trainers.length.toLocaleString('ar-SA')} مدرب</span></div>
      <form className="workspace-toolbar" action="/admin/training/trainers"><div><label htmlFor="trainer-search">البحث بالاسم أو التخصص</label><input id="trainer-search" type="search" name="q" defaultValue={q} maxLength={160} /></div><button className="button secondary">بحث</button>{q && <Link href="/admin/training/trainers">مسح البحث</Link>}</form>
      {visible.length ? <div className="training-list">{visible.map((trainer) => <article className="panel" key={trainer.id}><div className="training-section-heading"><div><h3>{trainer.display_name}</h3>{trainer.specialty && <p>{trainer.specialty}</p>}</div><ActiveBadge active={trainer.active} /></div>{trainer.bio && <p className="training-preserve">{trainer.bio}</p>}<p className="hint training-meta">{trainer.user_id ? 'مرتبط بحساب مدرب' : 'ملف عرض دون حساب مرتبط'} · {assignments.filter((assignment) => assignment.trainer_id === trainer.id && assignment.active).length.toLocaleString('ar-SA')} دفعة مسندة</p><details className="training-edit"><summary>تعديل ملف المدرب</summary><TrainerForm item={trainer} accounts={accounts} trainers={trainers} assignedOfferings={offerings.filter(offering => assignments.some(assignment => assignment.active && assignment.trainer_id === trainer.id && assignment.offering_id === offering.id))} /></details></article>)}</div> : <EmptyTraining title={q ? 'لا توجد نتائج مطابقة' : 'لم تُضف ملفات مدربين بعد'} description={q ? 'جرّب اسمًا أو تخصصًا آخر.' : 'أضف بيانات المدرب، ثم أسنده من صفحة الدفعة. ربط الحساب اختياري لإنشاء الملف.'} />}
    </section>
  </>;
}
