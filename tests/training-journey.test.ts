import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courseJourney } from '../src/lib/training/journey';
import type { TrainingCourse, TrainingOffering } from '../src/lib/training/types';

const course = { id: 'c1', slug: 'c', title: 'Course', summary: 'Summary', outcomes: ['Outcome'], audience: 'People', prerequisites: '',
  category_id: 'cat', status: 'draft', version: 1 } as unknown as TrainingCourse;
const categories = [{ id: 'cat', name: 'Cat', slug: 'cat', description: '', active: true, version: 1 }] as never[];
const offering = (status: string) => ({ id: 'o1', course_id: 'c1', status }) as unknown as TrainingOffering;

test('journey moves from course info to offering, schedule and publication in order', () => {
  const states = (input: Parameters<typeof courseJourney>[0]) => courseJourney(input).map(step => step.state).join(',');
  assert.equal(states({ course: { ...course, audience: '' }, categories, offerings: [], sessions: [], assignments: [] }), 'current,todo,todo,todo');
  assert.equal(states({ course, categories, offerings: [], sessions: [], assignments: [] }), 'done,current,todo,todo');
  assert.equal(states({ course, categories, offerings: [offering('draft')], sessions: [], assignments: [] }), 'done,done,current,todo');
  const ready = { sessions: [{ offering_id: 'o1', active: true }] as never[], assignments: [{ offering_id: 'o1', trainer_id: 't', active: true }] };
  assert.equal(states({ course, categories, offerings: [offering('draft')], ...ready }), 'done,done,done,current');
  assert.equal(states({ course: { ...course, status: 'published' } as TrainingCourse, categories, offerings: [offering('published')], ...ready }), 'done,done,done,done');
  const steps = courseJourney({ course, categories, offerings: [offering('draft')], sessions: [], assignments: [] });
  assert.equal(steps[2].href, '/admin/training/offerings/o1?tab=sessions');
  assert.equal(courseJourney({ course, categories, offerings: [offering('archived')], sessions: [], assignments: [] })[1].state, 'current');
});
