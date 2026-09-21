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

test('every course and offering action that changes the offering version blocks while any training draft is unsaved', () => {
  const forms = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');
  const frame = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');

  assert.match(component(forms, 'TrainerAssignmentForm', 'UnassignTrainerForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'UnassignTrainerForm', 'PublishOfferingForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'PublishOfferingForm', 'PublishCourseForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'PublishCourseForm', 'TransitionForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'TransitionForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.doesNotMatch(component(forms, 'TransitionForm'), /blockWhenDirty=\{transition\.status === 'published'\}/);

  assert.match(frame, /const blockedByDraft = blockWhenDirty && hasUnsaved/);
  assert.match(frame, /if \(blockWhenDirty && hasUnsaved\) return \{ error: 'احفظ التعديلات أو تراجع عنها قبل تنفيذ هذا الإجراء\.' \}/);
  assert.match(frame, /disabled=\{submitBlocked\}/);
});


test('editing registers its draft synchronously before publication controls can observe stale context', () => {
  const frame = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');
  const start = frame.indexOf('setValue: (name, value) =>');
  const end = frame.indexOf('} }}>', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const editHandler = frame.slice(start, end);
  const register = editHandler.indexOf('setDraftDirty(prefix, true)');
  const update = editHandler.indexOf("dispatch({ type: 'edit'");
  assert.ok(register >= 0, 'an edit must register the page-wide dirty state without waiting for an effect');
  assert.ok(update >= 0);
  assert.ok(register < update, 'the publication guard must be notified before the draft reducer update');
});
