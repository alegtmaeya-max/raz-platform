import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { publishedCourseChangeConfirmation } from '../src/components/training/form-controls';

function component(source: string, name: string, nextName?: string) {
  const start = source.indexOf(`export function ${name}`);
  assert.notEqual(start, -1, `${name} must remain exported`);
  const end = nextName ? source.indexOf(`export function ${nextName}`, start) : source.length;
  assert.notEqual(end, -1, `${nextName} must remain after ${name}`);
  return source.slice(start, end);
}

test('public training state changes require an explicit confirmation', () => {
  const forms = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');
  const offering = component(forms, 'PublishOfferingForm', 'PublishCourseForm');
  const course = component(forms, 'PublishCourseForm', 'TransitionForm');
  const transition = component(forms, 'TransitionForm');

  assert.match(offering, /confirmationMessage=\{confirmationMessage\}/);
  assert.match(offering, /ستظهر صفحة الدورة وهذه الدفعة للمتدربين/);
  assert.match(offering, /سيُعاد فتح التسجيل وفق موعده/);
  assert.match(offering, /ستظهر هذه الدفعة للمتدربين في صفحة الدورة/);
  assert.match(course, /confirmationMessage="ستظهر صفحة الدورة للمتدربين في الكتالوج دون نشر دفعاتها/);
  assert.match(transition, /transition\.status === 'closed'/);
  assert.match(transition, /سيتوقف قبول تسجيلات جديدة في هذه الدفعة فورًا/);
  assert.match(transition, /بقاء وصول المسجلين الحاليين/);
});

test('training form validates and blocks drafts before asking for confirmation', () => {
  const form = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');
  const submit = form.slice(form.indexOf('onSubmit={(event)'), form.indexOf('onInvalidCapture'));

  assert.ok(submit.indexOf('if (blockedByDraft)') < submit.indexOf('const currentErrors'));
  assert.ok(submit.indexOf('const currentErrors') < submit.indexOf("typeof confirmationMessage === 'function'"));
  assert.match(submit, /if \(confirmation && !window\.confirm\(confirmation\)\) event\.preventDefault\(\)/);
});

test('editing content already visible to learners requires an impact confirmation', () => {
  const forms = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');
  const course = component(forms, 'CourseForm', 'OfferingForm');
  const offering = component(forms, 'OfferingForm', 'SessionForm');
  const session = component(forms, 'SessionForm', 'TrainerAssignmentForm');
  const assignment = component(forms, 'TrainerAssignmentForm', 'UnassignTrainerForm');
  const unassignment = component(forms, 'UnassignTrainerForm', 'PublishOfferingForm');

  assert.match(course, /confirmationMessage=\{item\?\.status === 'published'/);
  assert.match(course, /publishedCourseChangeConfirmation\(item\.slug/);
  for (const source of [offering, session, assignment, unassignment]) {
    assert.match(source, /confirmationMessage=\{(?:item\?\.|offering\.)status === 'published'/);
    assert.match(source, /status === 'closed'/);
  }
  assert.match(offering, /المسجلون الحاليون/);
  assert.match(session, /المسجلون الحاليون/);
  assert.match(assignment, /للمسجلين الحاليين/);
  assert.match(unassignment, /المسجلون الحاليون/);
});

test('published course link changes explain the broken-link impact', () => {
  assert.match(
    publishedCourseChangeConfirmation('leadership', 'leadership-advanced'),
    /تتوقف الروابط التي سبق مشاركتها عن العمل/,
  );
  assert.match(
    publishedCourseChangeConfirmation('leadership', 'leadership'),
    /ستظهر التغييرات المحفوظة فورًا للمتدربين/,
  );
});
