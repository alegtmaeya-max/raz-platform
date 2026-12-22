import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { readTrainingCourseWorkspace, readTrainingWorkspace } from '@/lib/training/server';
import { requireStaff } from '@/lib/access/server';
import { hasPermission } from '@/lib/access/types';
import { OfferingForm } from '@/components/training/entity-forms';
import { TrainingHeading } from '@/components/training/display';
import { instantToLocal, roundUpToStep } from '@/lib/training/schedule-rules';

export const metadata: Metadata = { title: 'إضافة دفعة' };
export const dynamic = 'force-dynamic';

/** One page for a new offering: every field is open, the registration window starts now, and the single save button stays in view. */
export default async function NewTrainingOffering({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await readTrainingCourseWorkspace(id);
  if (!data?.course) notFound();
  const course = data.course;
  const nowDefault = roundUpToStep(instantToLocal(Date.now()));
  // The trainer is chosen in this form, so only someone allowed to assign trainers sees the list.
  const { context } = await requireStaff('training.manage');
  const trainers = hasPermission(context, 'trainers.assign') ? (await readTrainingWorkspace()).trainers.filter((trainer) => trainer.active) : undefined;
  return <>
    <TrainingHeading title="إضافة دفعة" description={`موعد تنفيذ جديد لدورة «${course.title}». تُحفظ كمسودة بمدربها ورابط الاجتماع أو مقرها، ثم تضيف الجلسات وتنشرها.`} back={{ href: `/admin/training/courses/${course.id}`, label: course.title }} />
    {course.status === 'archived'
      ? <p className="notice">الدورة مؤرشفة؛ استعدها كمسودة قبل إضافة دفعة جديدة.</p>
      : <section className="panel training-editor-card training-offering-create"><OfferingForm courseId={course.id} nowDefault={nowDefault} trainers={trainers} /></section>}
  </>;
}
