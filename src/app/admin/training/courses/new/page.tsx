import { readTrainingCourseCreateContext } from '@/lib/training/server';
import { CourseForm } from '@/components/training/entity-forms';
import { InlineCategory } from '@/components/training/editor-inline-forms';
import { TrainingHeading } from '@/components/training/display';
import { CourseJourney } from '@/components/training/journey';

export default async function NewTrainingCourse() {
  const { categories } = await readTrainingCourseCreateContext();
  return <><TrainingHeading title="إضافة دورة" description="ابدأ بالمعلومات الأساسية. تُحفظ الدورة كمسودة لا يراها المتدربون حتى تنشرها." back={{ href: '/admin/training/courses', label: 'الدورات' }} />
    <CourseJourney newCourse steps={[
      { id: 'info', label: 'عن الدورة', hint: 'الاسم والوصف والتصنيف وماذا سيتعلم المتدرب', href: '#', state: 'current' },
      { id: 'offering', label: 'الموعد والمقاعد', hint: 'متى تبدأ، وكم متدربًا، وبكم', href: '#', state: 'todo' },
      { id: 'schedule', label: 'الجلسات والمدرب', hint: 'جدول اللقاءات ومن يقدّمها', href: '#', state: 'todo' },
      { id: 'publish', label: 'مراجعة ونشر', hint: 'معاينة ما سيراه المتدرب ثم النشر', href: '#', state: 'todo' },
    ]} />
    <section className="panel training-editor-card"><div className="training-section-heading"><h2>معلومات الدورة</h2><span className="training-status training-status-draft">مسودة جديدة</span></div><InlineCategory /><CourseForm categories={categories} /></section>
  </>;
}
