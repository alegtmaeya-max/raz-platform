import assert from 'node:assert/strict';
import { test } from 'node:test';
import { losesTrainingDraft, preservesTrainingDraft } from '../src/lib/training/navigation';
import { createTrainingDraft, trainingDraftReducer } from '../src/components/training/form-controls';

test('only same-editor tab, focus and anchor navigation preserve a mounted training draft', () => {
  const current = 'https://example.test/admin/training/courses/one?tab=details';
  for (const next of ['?tab=offerings', '?tab=details&focus=audience', '#training-publication', '/admin/training/courses/one']) assert.equal(preservesTrainingDraft(current, next), true, next);
  for (const next of ['/admin/training/courses/two', '/courses', '?q=changed', 'https://other.example/admin/training/courses/one', 'javascript:alert(1)']) assert.equal(preservesTrainingDraft(current, next), false, next);
});

test('browser history traversal warns only when it would unmount a dirty editor', () => {
  const current = 'https://example.test/admin/training/offerings/one?tab=schedule';
  for (const next of [
    'https://example.test/admin/training/courses/one',
    'https://example.test/admin/training/offerings/two?tab=schedule',
    'https://example.test/courses/course-one',
  ]) assert.equal(losesTrainingDraft(current, next), true, next);
  for (const next of [
    'https://example.test/admin/training/offerings/one?tab=trainers',
    'https://example.test/admin/training/offerings/one?tab=schedule&focus=starts_at',
    'https://example.test/admin/training/offerings/one?tab=schedule#training-publication',
  ]) assert.equal(losesTrainingDraft(current, next), false, next);
});

test('discard resets fields and version as one latest server snapshot without altering other drafts', () => {
  const original = createTrainingDraft({ title: 'قديم' }, 3);
  const dirty = trainingDraftReducer(original, { type: 'edit', name: 'title', value: 'غير محفوظ' });
  const other = trainingDraftReducer(createTrainingDraft({ name: 'تصنيف' }, 1), { type: 'edit', name: 'name', value: 'تعديل آخر' });
  const discarded = trainingDraftReducer(dirty, { type: 'discard', defaults: { title: 'المحفوظ حاليًا' }, version: 5 });
  assert.deepEqual(discarded, { values: { title: 'المحفوظ حاليًا' }, baseline: { title: 'المحفوظ حاليًا' }, version: 5, dirty: false });
  assert.equal(other.dirty, true);
  assert.equal(other.values.name, 'تعديل آخر');
});
