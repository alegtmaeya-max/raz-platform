import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preservesTrainingDraft } from '../src/lib/training/navigation';
import { createTrainingDraft, trainingDraftReducer } from '../src/components/training/form-controls';

test('only same-editor tab, focus and anchor navigation preserve a mounted training draft', () => {
  const current = 'https://example.test/admin/training/courses/one?tab=details';
  for (const next of ['?tab=offerings', '?tab=details&focus=audience', '#training-publication', '/admin/training/courses/one']) assert.equal(preservesTrainingDraft(current, next), true, next);
  for (const next of ['/admin/training/courses/two', '/courses', '?q=changed', 'https://other.example/admin/training/courses/one', 'javascript:alert(1)']) assert.equal(preservesTrainingDraft(current, next), false, next);
});

test('discard resets fields and version as one latest server snapshot without altering other drafts', () => {
  const original = createTrainingDraft({ title: 'قديم' }, 3);
  const dirty = trainingDraftReducer(original, { type: 'edit', name: 'title', value: 'غير محفوظ' });
  const other = trainingDraftReducer(createTrainingDraft({ name: 'تصنيف' }, 1), { type: 'edit', name: 'name', value: 'تعديل آخر' });
  const discarded = trainingDraftReducer(dirty, { type: 'discard', defaults: { title: 'المحفوظ حاليًا' }, version: 5 });
  assert.deepEqual(discarded, { values: { title: 'المحفوظ حاليًا' }, version: 5, dirty: false });
  assert.equal(other.dirty, true);
  assert.equal(other.values.name, 'تعديل آخر');
});
