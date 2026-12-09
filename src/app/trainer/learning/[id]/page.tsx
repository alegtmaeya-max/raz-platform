import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { readLearning } from '@/lib/product/server';
import { LearningPanel } from '@/components/product/learning-workspace';
import { Assessments } from '@/components/product/assessments';
import { Activities } from '@/components/product/activities';
import { LearningReport } from '@/components/product/learning-report';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export default async function TrainerLearning({params}:{params:Promise<{id:string}>}) {
  await requireStaff('trainer.portal');const {id}=await params;const workspace=await readLearning(id,'staff');
  return <div className="product-shell"><Link href="/trainer">دفعاتي</Link><h1>مساحة تعلم الدفعة</h1><LearningPanel offering={id} workspace={workspace}/><Assessments offering={id} portal="staff" learners={workspace.learners} resultsPortal="trainer"/><Activities offering={id} portal="trainer"/><LearningReport offering={id} portal="trainer"/></div>;
}
