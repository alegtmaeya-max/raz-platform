import { requireStaff } from '@/lib/access/server';
import type { LearningMatrix } from '@/lib/product/results';
import { LearningMatrixView } from './results-view';

/** «تقرير التعلم»: the permission is the database function's; a person who may not read it simply gets no tab/section. */
export async function LearningReport({ offering, portal }: { offering: string; portal: 'admin' | 'trainer' }) {
  const { db } = await requireStaff(portal === 'admin' ? 'learning.manage' : 'trainer.portal');
  const { data, error } = await db.rpc('learning_matrix', { target_offering: offering });
  if (error || !data || !Array.isArray(data.rows) || !Array.isArray(data.items)) throw new Error('Learning report unavailable');
  return <LearningMatrixView offering={offering} matrix={data as LearningMatrix} portal={portal} />;
}
