import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(path, 'utf8');
const forms = read('src/components/training/entity-forms.tsx');
const coursePage = read('src/app/admin/training/courses/[id]/page.tsx');
const css = read('src/app/admin/workspace.css');

test('course fields a draft may skip but publishing needs are marked as such, never as optional', () => {
  for (const name of ['category_id', 'audience', 'outcomes']) assert.match(forms, new RegExp(`name="${name}"[^>]*publishRequired|publishRequired[^>]*name="${name}"`), name);
  assert.match(read('src/components/training/form.tsx'), /مطلوب قبل النشر/);
});

test('an online offering shows one required meeting link and an in-person one a required place; the trainer is chosen in the same form', () => {
  assert.match(forms, /name="meeting_url" label="رابط الاجتماع" required/);
  assert.match(forms, /name="location" label="مقر التدريب" required/);
  assert.match(forms, /name="trainer_id" label="مدرب الدفعة"/);
  assert.match(forms, /!item && trainers &&/, 'the trainer choice appears for new offerings only');
});

test('the empty offerings tab keeps its action inside the dashed box instead of beside it', () => {
  assert.match(coursePage, /<EmptyTraining[^>]*primary: true/);
  assert.match(coursePage, /offerings\.length > 0 && <div className="training-section-actions">/);
});

test('the admin has one scrollbar style and one field style', () => {
  assert.match(css, /scrollbar-width:thin/);
  assert.match(css, /::-webkit-scrollbar-thumb/);
  assert.match(css, /\.workspace :is\(\.training-field,\.ui-field/);
});

test('none of the new interface text uses a middle dot', () => {
  for (const text of [forms, coursePage, read('src/lib/training/validation.ts'), read('src/lib/training/actions.ts')]) assert.doesNotMatch(text, /·/);
});
