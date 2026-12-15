import { coursePublicationChecks } from './publication';
import type { TrainingAssignment, TrainingCategory, TrainingCourse, TrainingOffering, TrainingSession } from './types';

export type JourneyStep = { id: 'info' | 'offering' | 'schedule' | 'publish'; label: string; hint: string; href: string; state: 'done' | 'current' | 'todo' };

/** The four guided steps a non-technical editor follows from a new course to a published offering. */
export function courseJourney(input: {
  course: TrainingCourse; categories: TrainingCategory[]; offerings: TrainingOffering[];
  sessions: TrainingSession[]; assignments: TrainingAssignment[]; focusOfferingId?: string;
}): JourneyStep[] {
  const { course } = input;
  const courseHref = `/admin/training/courses/${course.id}`;
  const own = input.offerings.filter(item => item.course_id === course.id && item.status !== 'archived');
  const target = own.find(item => item.id === input.focusOfferingId) ?? own.find(item => item.status !== 'published') ?? own[0];
  const infoReady = coursePublicationChecks(course, input.categories).filter(check => check.id !== 'course-status').every(check => check.ready);
  const scheduleReady = Boolean(target) && input.sessions.some(s => s.offering_id === target!.id && s.active)
    && input.assignments.some(a => a.offering_id === target!.id && a.active);
  const published = course.status === 'published' && target?.status === 'published';
  const offeringHref = (tab: string) => target ? `/admin/training/offerings/${target.id}?tab=${tab}` : `${courseHref}?tab=offerings`;
  const raw: Array<Omit<JourneyStep, 'state'> & { done: boolean }> = [
    { id: 'info', label: 'عن الدورة', hint: 'الاسم والوصف والتصنيف وماذا سيتعلم المتدرب', href: `${courseHref}?tab=info`, done: infoReady },
    { id: 'offering', label: 'الموعد والمقاعد', hint: 'متى تبدأ، وكم متدربًا، وبكم', href: target ? offeringHref('overview') : `${courseHref}?tab=offerings`, done: Boolean(target) },
    { id: 'schedule', label: 'الجلسات والمدرب', hint: 'جدول اللقاءات ومن يقدّمها', href: offeringHref('sessions'), done: scheduleReady },
    { id: 'publish', label: 'مراجعة ونشر', hint: 'معاينة ما سيراه المتدرب ثم النشر', href: target ? offeringHref('overview') : `${courseHref}?tab=publish`, done: published },
  ];
  const current = raw.findIndex(step => !step.done);
  return raw.map(({ done, ...step }, index) => ({ ...step, state: done ? 'done' : index === current ? 'current' : 'todo' }));
}
