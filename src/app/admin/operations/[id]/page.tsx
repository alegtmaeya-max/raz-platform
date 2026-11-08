import Link from 'next/link';
import { requireStaff } from '@/lib/access/server';
import { readLearning } from '@/lib/product/server';
import { LearningPanel } from '@/components/product/learning-workspace';
import { Assessments } from '@/components/product/assessments';
import { Activities } from '@/components/product/activities';
import { RegistrationRoster } from '@/components/product/registration-roster';
import { CertificatesAdmin } from '@/components/product/certificates-admin';
import '@/components/product/product.css';
export const dynamic='force-dynamic';
export default async function OperationsOffering({params}:{params:Promise<{id:string}>}) {
  await requireStaff('training_admin');const {id}=await params;const workspace=await readLearning(id,'staff');
  return <div className="product-shell"><Link href="/admin/operations">التسجيل والتشغيل</Link><h1>تشغيل الدفعة</h1><p>المسجلون النشطون والمكملون: {workspace.learners.length}</p><RegistrationRoster offering={id}/><LearningPanel offering={id} workspace={workspace}/><Assessments offering={id} portal="staff" learners={workspace.learners}/><Activities offering={id} portal="admin"/><CertificatesAdmin offering={id}/></div>;
}
