import 'server-only';
import { requireLearner, requireStaff } from '@/lib/access/server';
import type { OfferingContext, TrainingCourseCreateContext, TrainingCoursePage, TrainingCourseWorkspace, TrainingOfferingWorkspace, TrainingOverview, TrainingWorkspace } from './types';
import { UUID_PATTERN } from './validation';

export async function readTrainingWorkspace(): Promise<TrainingWorkspace> {
  const { db } = await requireStaff('training.manage');
  const { data, error } = await db.rpc('training_workspace');
  const keys: Array<keyof TrainingWorkspace> = ['courses', 'offerings', 'categories', 'trainers', 'sessions', 'assignments', 'trainer_accounts'];
  if (error || !data || keys.some(key => !Array.isArray(data[key]))) throw new Error('Training workspace could not be loaded');
  return data as TrainingWorkspace;
}
export async function readTrainingOverview(): Promise<TrainingOverview> {
  const { db } = await requireStaff('training.manage');
  const { data, error } = await db.rpc('training_overview');
  const counts: Array<keyof TrainingOverview> = ['course_count', 'draft_count', 'offering_count', 'published_offering_count'];
  if (error || !data || !Array.isArray(data.recent_courses) || !Array.isArray(data.next_offerings)
    || counts.some(key => !Number.isSafeInteger(data[key]))) throw new Error('Training overview could not be loaded');
  return data as TrainingOverview;
}
export async function readTrainingCoursePage(input: { q: string; status: string; category: string; page: number; pageSize: number }): Promise<TrainingCoursePage> {
  const { db } = await requireStaff('training.manage');
  const { data, error } = await db.rpc('training_course_page', {
    search_text: input.q,
    filter_status: input.status,
    filter_category_id: input.category || null,
    page_number: input.page,
    page_size: input.pageSize,
  });
  if (error || !data || !Array.isArray(data.courses) || !Array.isArray(data.categories)
    || !Number.isSafeInteger(data.total) || !Number.isSafeInteger(data.page) || !Number.isSafeInteger(data.page_size)) {
    throw new Error('Training course page could not be loaded');
  }
  return data as TrainingCoursePage;
}
export async function readTrainingCourseCreateContext(): Promise<TrainingCourseCreateContext> {
  const { db } = await requireStaff('training.manage');
  const { data, error } = await db.rpc('training_course_create_context');
  if (error || !data || !Array.isArray(data.categories)) throw new Error('Training course create context could not be loaded');
  return data as TrainingCourseCreateContext;
}
export async function readTrainingCourseWorkspace(id: string): Promise<TrainingCourseWorkspace | null> {
  if (!UUID_PATTERN.test(id)) return null;
  const { db } = await requireStaff('training.manage');
  const { data, error } = await db.rpc('training_course_workspace', { target_course_id: id });
  const keys: Array<keyof Omit<TrainingCourseWorkspace, 'course'>> = ['offerings', 'categories', 'sessions', 'assignments'];
  if (error || !data || keys.some(key => !Array.isArray(data[key]))) throw new Error('Training course workspace could not be loaded');
  return data as TrainingCourseWorkspace;
}
export async function readTrainingOfferingWorkspace(id: string): Promise<TrainingOfferingWorkspace | null> {
  if (!UUID_PATTERN.test(id)) return null;
  const { db } = await requireStaff('training.manage');
  const { data, error } = await db.rpc('training_offering_workspace', { target_offering_id: id });
  const keys: Array<keyof TrainingOfferingWorkspace> = ['courses', 'offerings', 'categories', 'trainers', 'sessions', 'assignments', 'trainer_accounts'];
  if (error || !data || keys.some(key => !Array.isArray(data[key]))) throw new Error('Training offering workspace could not be loaded');
  return data as TrainingOfferingWorkspace;
}
export async function readOfferingContext(id: string, role: 'learner' | 'trainer'): Promise<OfferingContext | null> {
  const { db } = role === 'trainer' ? await requireStaff('trainer.portal') : await requireLearner();
  if (!UUID_PATTERN.test(id)) return null;
  const { data, error } = await db.rpc('training_offering_context', { offering_id: id });
  if (error?.code === '42501' || error?.code === '22023') return null;
  if (error || !data || !data.course || !data.offering || !Array.isArray(data.sessions) || !Array.isArray(data.trainers)) throw new Error('Offering context could not be loaded');
  return data as OfferingContext;
}
