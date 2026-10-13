import { readTrainingCourseCreateContext } from '@/lib/training/server';
import { CourseForm } from '@/components/training/entity-forms';
import { InlineCategory } from '@/components/training/editor-inline-forms';
import { TrainingHeading } from '@/components/training/display';

export default async function NewTrainingCourse() {
  const { categories } = await readTrainingCourseCreateContext();
  return <><TrainingHeading title="إضافة دورة" description="ابدأ بالمعلومات الأساسية. يمكنك إكمال بقية التفاصيل وتجهيز موعد التنفيذ بعد حفظ المسودة." back={{ href: '/admin/training/courses', label: 'الدورات' }} />
    <section className="panel training-editor-card"><div className="training-section-heading"><h2>معلومات الدورة</h2><span className="training-status training-status-draft">مسودة جديدة</span></div><InlineCategory /><CourseForm categories={categories} /></section>
  </>;
}
