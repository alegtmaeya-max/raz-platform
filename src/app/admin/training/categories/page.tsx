import { readTrainingWorkspace } from '@/lib/training/server';
import { CategoryForm } from '@/components/training/entity-forms';
import { ActiveBadge, TrainingHeading, EmptyTraining } from '@/components/training/display';
import { RemovalButton, RestoreButton } from '@/components/ui/removal-dialog';

export default async function TrainingCategories() {
  const { categories, courses } = await readTrainingWorkspace();
  return <><TrainingHeading title="تصنيفات الدورات" description="نظّم الدورات حسب المجالات ليسهل على المتدرب الوصول إلى ما يناسبه." />
    <details className="panel training-create" id="new-category" open={!categories.length}><summary>إضافة تصنيف</summary><CategoryForm /></details>
    <section className="training-section"><div className="training-section-heading"><h2>التصنيفات الحالية</h2><span className="hint">{categories.length.toLocaleString('ar-SA-u-nu-latn')} تصنيف</span></div>
      {categories.length ? <div className="training-list">{categories.map((category) => <article className="panel" key={category.id}><div className="training-section-heading"><h3>{category.name}</h3><ActiveBadge active={category.active} /></div>{category.description && <p>{category.description}</p>}<div className="ui-card-actions">{!category.active && <RestoreButton entity="category" id={category.id} version={category.version} size="sm" />}<RemovalButton entity="category" id={category.id} size="sm" /></div><details className="training-edit"><summary>تعديل التصنيف</summary><CategoryForm item={category} courses={courses} /></details></article>)}</div> : <EmptyTraining title="أضف أول تصنيف" description="مثل القيادة أو المهارات المهنية. يلزم ربط الدورة بتصنيف مفعّل قبل نشرها." />}
    </section>
  </>;
}
