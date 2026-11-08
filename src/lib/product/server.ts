import 'server-only';
import { notFound } from 'next/navigation';
import { requireLearner,requireStaff } from '@/lib/access/server';
import { UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import type { LearningWorkspace } from './types';
export async function readLearning(id:string,portal:'learner'|'staff') {
  if(!productModulesEnabled()||!UUID_PATTERN.test(id))notFound();
  const access=portal==='staff'?await requireStaff():await requireLearner();
  const {data,error}=await access.db.rpc('learning_workspace',{target_offering:id,learner_only:portal==='learner'});
  if(error?.code==='42501'||error?.code==='22023')notFound();
  if(error||!data||!Array.isArray(data.materials)||!Array.isArray(data.sessions)||!Array.isArray(data.learners)||!Array.isArray(data.attendance)||typeof data.can_edit!=='boolean')throw new Error('Learning workspace unavailable');
  return data as LearningWorkspace;
}
