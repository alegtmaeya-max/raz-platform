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

test('every course and offering action that changes the offering version blocks while another training draft is unsaved', () => {
  const forms = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');
  const frame = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');

  assert.match(component(forms, 'TrainerAssignmentForm', 'UnassignTrainerForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'UnassignTrainerForm', 'PublishOfferingForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'PublishOfferingForm', 'PublishCourseForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'PublishCourseForm', 'TransitionForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.match(component(forms, 'TransitionForm'), /<TrainingForm[^>]*\bblockWhenDirty\b/);
  assert.doesNotMatch(component(forms, 'TransitionForm'), /blockWhenDirty=\{transition\.status === 'published'\}/);

  assert.match(frame, /const blockedByDraft = blockWhenDirty && hasUnsavedExcept\(prefix\)/);
  assert.match(frame, /if \(blockWhenDirty && hasUnsavedExcept\(prefix\)\) return \{ error: 'احفظ التعديلات أو تراجع عنها قبل تنفيذ هذا الإجراء\.' \}/);
  assert.match(frame, /disabled=\{submitBlocked\}/);
});

test('the draft guard excludes the current editable action form so trainer assignment remains submittable', () => {
  const controls = readFileSync(new URL('../src/components/training/form-controls.tsx', import.meta.url), 'utf8');
  const frame = readFileSync(new URL('../src/components/training/frame.tsx', import.meta.url), 'utf8');
  assert.match(controls, /id !== currentId && dirty/);
  assert.match(frame, /hasOtherTrainingDraft\(dirtyForms, id\)/);
});


test('editing registers its draft synchronously before publication controls can observe stale context', () => {
  const frame = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');
  const start = frame.indexOf('setValue: (name, value) =>');
  const end = frame.indexOf('} }}>', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const editHandler = frame.slice(start, end);
  const register = editHandler.indexOf('setDraftDirty(prefix, trainingFieldsDiffer');
  const update = editHandler.indexOf("dispatch({ type: 'edit'");
  assert.ok(register >= 0, 'an edit must register the page-wide dirty state without waiting for an effect');
  assert.ok(update >= 0);
  assert.ok(register < update, 'the publication guard must be notified before the draft reducer update');
});

test('archive transitions require an explicit confirmation and explain an occupied offering is not restorable', () => {
  const forms = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');
  const frame = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');
  const transitions = component(forms, 'TransitionForm');

  assert.match(transitions, /confirmationMessage=\{transition\.status === 'closed'/);
  assert.match(transitions, /transition\.status === 'archived'/);
  assert.match(transitions, /لن يمكن استعادتها كمسودة ما دامت تسجيلاتها محفوظة/);
  assert.match(frame, /if \(confirmationMessage && !window\.confirm\(confirmationMessage\)\) event\.preventDefault\(\)/);
  assert.ok(frame.indexOf("if (first) {") < frame.indexOf('window.confirm(confirmationMessage)'), 'field validation must run before archive confirmation');
});
