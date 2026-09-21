import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function component(source: string, name: string, nextName?: string) {
  const start = source.indexOf(`export function ${name}`);
  assert.notEqual(start, -1, `${name} must remain exported`);
  const end = nextName ? source.indexOf(`export function ${nextName}`, start) : source.length;
  assert.notEqual(end, -1, `${nextName} must remain after ${name}`);
  return source.slice(start, end);
}

test('every course and offering publication path blocks while any training draft is unsaved', () => {
  const forms = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');
  const frame = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');

  assert.match(component(forms, 'PublishOfferingForm', 'PublishCourseForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'PublishCourseForm', 'TransitionForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'TransitionForm'), /blockWhenDirty=\{transition\.status === 'published'\}/);

  assert.match(frame, /const blockedByDraft = blockWhenDirty && hasUnsaved/);
  assert.match(frame, /if \(blockWhenDirty && hasUnsaved\) return \{ error: 'احفظ التعديلات أو تراجع عنها قبل النشر\.' \}/);
  assert.match(frame, /disabled=\{submitBlocked\}/);
});
