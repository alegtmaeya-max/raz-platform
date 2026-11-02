import Link from 'next/link';
import { readLearning } from '@/lib/product/server';
import { LearningPanel } from '@/components/product/learning-workspace';
import { Assessments } from '@/components/product/assessments';
import { Activities } from '@/components/product/activities';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export const metadata={title:'مساحة التعلم'};
export default async function Learn({params}:{params:Promise<{id:string}>}) {
  const {id}=await params;const workspace=await readLearning(id,'learner');
  // Learner portal deliberately hides staff tools, even for a dual-role account.
  return <main id="main" tabIndex={-1} className="container section product-shell"><Link href={`/my-courses/${id}`}>تفاصيل الدورة</Link><h1>مساحة التعلم</h1><LearningPanel offering={id} workspace={{...workspace,can_edit:false,learners:[]}}/><Assessments offering={id} portal="learner"/><Activities offering={id} portal="learner"/></main>;
}
