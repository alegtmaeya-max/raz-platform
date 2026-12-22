import Link from 'next/link';
import { notFound } from 'next/navigation';
import { productModulesEnabled } from '@/lib/product/config';
import { readOfferingContext } from '@/lib/training/server';
import { requireLearner } from '@/lib/access/server';
import { readLearning } from '@/lib/product/server';
import { OfferingOverview } from '@/components/training-shared/offering-overview';
import { LearningPanel } from '@/components/product/learning-workspace';
import { Assessments } from '@/components/product/assessments';
import { Activities } from '@/components/product/activities';
import { CourseTabs } from '@/components/learner/course-tabs';
import { Checklist } from '@/components/learner/certificate-checklist';
import { parseTab } from '@/lib/learner/course-tabs';
import type { CardData, Dashboard } from '@/lib/learner/dashboard';
import '@/components/product/product.css';
import '../my-courses.css';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'تفاصيل دورتي' };

// One page, four sections (الجلسات، المحتوى، الأنشطة، الشهادة). The old «مساحة التعلم» address redirects to the matching one.
export default async function MyOffering({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string | string[] }> }) {
  const { id } = await params;
  const product = productModulesEnabled();
  const tab = parseTab((await searchParams).tab, product);
  const value = await readOfferingContext(id, 'learner');
  if (!value) notFound();
  const tabs = <CourseTabs offeringId={id} current={tab} product={product} />;
  const back = <p style={{ marginBlockEnd: '1rem' }}><Link href="/my-courses">العودة إلى دوراتي</Link></p>;

  if (tab === 'sessions') return <main id="main" tabIndex={-1} className="container section">{back}<OfferingOverview value={value} tabs={tabs} /></main>;

  const heading = <div className="page-heading"><span className="eyebrow">دورتي التدريبية</span><h1>{value.course.title}</h1></div>;
  if (tab === 'certificate') {
    const { db } = await requireLearner();
    const { data } = await db.rpc('learner_dashboard');
    const card = ((data as Dashboard | null)?.enrollments ?? []).find((item: CardData) => item.offering_id === id);
    return <main id="main" tabIndex={-1} className="container section">{back}{heading}{tabs}
      {card ? <Checklist card={card} product={product} /> : <section className="panel"><h2>الشهادة</h2><p>تظهر شروط الشهادة هنا بعد تأكيد تسجيلك في هذه الدفعة.</p></section>}
    </main>;
  }

  const workspace = await readLearning(id, 'learner');
  // The learner portal deliberately hides staff tools, even for a dual-role account.
  return <main id="main" tabIndex={-1} className="container section product-shell">{back}{heading}{tabs}
    {tab === 'content'
      ? <LearningPanel offering={id} workspace={{ ...workspace, can_edit: false, learners: [] }} />
      : <><Assessments offering={id} portal="learner" /><Activities offering={id} portal="learner" /></>}
  </main>;
}
