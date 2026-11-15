import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createTrainingDraft, hasOtherTrainingDraft, isTrainingSubmitBlocked, TRAINING_DRAFT_DISCARDED_MESSAGE, trainingDraftAnnouncement, trainingDraftReducer, trainingFieldsDiffer } from '../src/components/training/form-controls';

test('saving a sibling form preserves unsaved fields together with their original concurrency token', () => {
  const initial = createTrainingDraft({ title: 'عنوان محفوظ', capacity: '20' }, 3);
  const draft = trainingDraftReducer(initial, { type: 'edit', name: 'title', value: 'عنوان أعمل عليه' });
  const afterSiblingSave = trainingDraftReducer(draft, {
    type: 'refresh', defaults: { title: 'عنوان عُدّل في تبويب آخر', capacity: '25' }, version: 4,
  });
  assert.equal(afterSiblingSave.values.title, 'عنوان أعمل عليه');
  assert.equal(afterSiblingSave.values.capacity, '20');
  assert.equal(afterSiblingSave.version, 3, 'a stale payload must not acquire permission to overwrite version 4');
  assert.equal(afterSiblingSave.dirty, true);
  assert.equal(initial.values.title, 'عنوان محفوظ');
});

test('untouched forms receive both the latest values and version after another action', () => {
  const refreshed = trainingDraftReducer(createTrainingDraft({ capacity: '20' }, 3), {
    type: 'refresh', defaults: { capacity: '25' }, version: 4,
  });
  assert.deepEqual(refreshed, { values: { capacity: '25' }, baseline: { capacity: '25' }, version: 4, dirty: false });
});

test('returning every edited field to its saved value clears the draft guard', () => {
  const initial = createTrainingDraft({ title: 'عنوان محفوظ', capacity: '20' }, 3);
  const edited = trainingDraftReducer(initial, { type: 'edit', name: 'title', value: 'عنوان مؤقت' });
  assert.equal(edited.dirty, true);
  const restored = trainingDraftReducer(edited, { type: 'edit', name: 'title', value: 'عنوان محفوظ' });
  assert.equal(restored.dirty, false);
  assert.equal(trainingFieldsDiffer(restored.values, restored.baseline), false);
  assert.deepEqual(restored.values, initial.values);
});

test('draft comparison detects added and removed fields as well as changed values', () => {
  assert.equal(trainingFieldsDiffer({ title: 'أ' }, { title: 'أ' }), false);
  assert.equal(trainingFieldsDiffer({ title: 'ب' }, { title: 'أ' }), true);
  assert.equal(trainingFieldsDiffer({ title: 'أ', slug: '' }, { title: 'أ' }), true);
  assert.equal(trainingFieldsDiffer({ title: 'أ' }, { title: 'أ', slug: '' }), true);
});

test('own save advances the version while a following refresh cannot erase a newer edit', () => {
  const defaults = { title: 'عنوان محفوظ' };
  const edited = trainingDraftReducer(createTrainingDraft(defaults, 3), { type: 'edit', name: 'title', value: 'العنوان الجديد' });
  const saved = trainingDraftReducer(edited, { type: 'saved', defaults, reset: false, sourceVersion: 3, savedVersion: 4 });
  assert.deepEqual(saved, { values: { title: 'العنوان الجديد' }, baseline: { title: 'العنوان الجديد' }, version: 4, dirty: false });
  const nextEdit = trainingDraftReducer(saved, { type: 'edit', name: 'title', value: 'تحسين إضافي' });
  const refreshed = trainingDraftReducer(nextEdit, { type: 'refresh', defaults: { title: 'العنوان الجديد' }, version: 4 });
  assert.equal(refreshed.values.title, 'تحسين إضافي');
  assert.equal(refreshed.version, 4);
  assert.equal(refreshed.dirty, true);
});

test('reusable creation forms keep version zero after success so the next record can be created', () => {
  const defaults = { name: '', active: 'true' };
  const edited = trainingDraftReducer(createTrainingDraft(defaults, 0), { type: 'edit', name: 'name', value: 'تصنيف أول' });
  const saved = trainingDraftReducer(edited, { type: 'saved', defaults, reset: true, sourceVersion: 0, savedVersion: 1 });
  assert.deepEqual(saved, { values: defaults, baseline: defaults, version: 0, dirty: false });
  const next = trainingDraftReducer(saved, { type: 'edit', name: 'name', value: 'تصنيف ثانٍ' });
  assert.equal(next.version, 0);
  assert.equal(next.values.name, 'تصنيف ثانٍ');
});

test('out-of-order refreshes cannot roll back a successful save but a newer server version can refresh a clean form', () => {
  const defaults = { title: 'النسخة القديمة' };
  const edited = trainingDraftReducer(createTrainingDraft(defaults, 3), { type: 'edit', name: 'title', value: 'نسختي المحفوظة' });
  const saved = trainingDraftReducer(edited, { type: 'saved', defaults, reset: false, sourceVersion: 3, savedVersion: 4 });
  const staleRefresh = trainingDraftReducer(saved, { type: 'refresh', defaults, version: 3 });
  assert.equal(staleRefresh.values.title, 'نسختي المحفوظة');
  assert.equal(staleRefresh.version, 4);
  const newerRefresh = trainingDraftReducer(staleRefresh, { type: 'refresh', defaults: { title: 'تحديث لاحق محفوظ' }, version: 5 });
  assert.equal(newerRefresh.values.title, 'تحديث لاحق محفوظ');
  assert.equal(newerRefresh.version, 5);
});

test('discard after a confirmed save restores that save while older server props are still in flight', () => {
  const defaults = { title: 'النسخة القديمة' };
  const edited = trainingDraftReducer(createTrainingDraft(defaults, 3), { type: 'edit', name: 'title', value: 'نسختي المحفوظة' });
  const saved = trainingDraftReducer(edited, { type: 'saved', defaults, reset: false, sourceVersion: 3, savedVersion: 4 });
  const nextEdit = trainingDraftReducer(saved, { type: 'edit', name: 'title', value: 'تعديل سألغيه' });
  const discarded = trainingDraftReducer(nextEdit, { type: 'discard', defaults, version: 3 });
  assert.equal(discarded.values.title, 'نسختي المحفوظة');
  assert.equal(discarded.version, 4);
  assert.equal(discarded.dirty, false);
  const refreshed = trainingDraftReducer(discarded, { type: 'refresh', defaults, version: 3 });
  assert.equal(refreshed.values.title, 'نسختي المحفوظة');
  assert.equal(refreshed.version, 4);
});


test('validation errors stay actionable instead of disabling the save control', () => {
  assert.equal(isTrainingSubmitBlocked(false, false, false), false);
  assert.equal(isTrainingSubmitBlocked(true, false, false), true);
  assert.equal(isTrainingSubmitBlocked(false, true, false), true);
  assert.equal(isTrainingSubmitBlocked(false, false, true), true);
});

test('a guarded action ignores its own editable draft but blocks drafts in sibling forms', () => {
  assert.equal(hasOtherTrainingDraft({}, 'assignment'), false);
  assert.equal(hasOtherTrainingDraft({ assignment: true }, 'assignment'), false);
  assert.equal(hasOtherTrainingDraft({ offering: true }, 'assignment'), true);
  assert.equal(hasOtherTrainingDraft({ assignment: true, offering: true }, 'assignment'), true);
});

test('action-only validation focuses its summary after a blocked submit', () => {
  const formSource = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');
  assert.match(formSource, /requestAnimationFrame\(\(\) => focusValidationSummary\(form, validationId\)\)/);
  assert.match(formSource, /tabIndex=\{validationPresentation === 'action' \? -1 : undefined\}/);
});

test('native validation keeps focus on the first invalid training field', () => {
  const formSource = readFileSync(new URL('../src/components/training/form.tsx', import.meta.url), 'utf8');
  assert.match(formSource, /touch\(field\.name\);/);
  assert.match(formSource, /querySelector\(':invalid'\) === field/);
  assert.match(formSource, /revealField\(event\.currentTarget, field\.name\)/);
});


test('dirty training forms expose a concise assistive status announcement', () => {
  assert.equal(trainingDraftAnnouncement(false), '');
  assert.match(trainingDraftAnnouncement(true), /تعديلات غير محفوظة/);
  assert.match(trainingDraftAnnouncement(true), /قبل تنفيذ إجراءات النشر والحالة والإسناد/);
});


test('discarding an unsaved training draft exposes a clear assistive confirmation', () => {
  assert.match(TRAINING_DRAFT_DISCARDED_MESSAGE, /تم التراجع/);
  assert.match(TRAINING_DRAFT_DISCARDED_MESSAGE, /غير المحفوظة/);
});


test('training feedback keeps its live status mounted before messages arrive', () => {
  const frameSource = readFileSync(new URL('../src/components/training/frame.tsx', import.meta.url), 'utf8');
  assert.match(frameSource, /className=\{message \? 'training-feedback' : undefined\}/);
  assert.match(frameSource, /<p className=\{message \? undefined : 'training-sr-only'\} role="status" aria-live="polite" aria-atomic="true">\{message\}<\/p>/);
  assert.doesNotMatch(frameSource, /\{message && <div className="training-feedback"><p role="status"/);
});

test('archived offering details stay read-only until the offering is restored', () => {
  const forms = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');
  const start = forms.indexOf('export function OfferingForm');
  const end = forms.indexOf('export function SessionForm', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const offeringForm = forms.slice(start, end);
  const archivedGuard = offeringForm.indexOf("if (item?.status === 'archived') return");
  const editableForm = offeringForm.indexOf('<TrainingForm');
  assert.ok(archivedGuard >= 0, 'archived offerings need a read-only guard');
  assert.ok(editableForm > archivedGuard, 'the archived guard must run before mounting editable controls');
  assert.match(offeringForm, /الدفعة مؤرشفة ومحفوظة للقراءة/);
});


test('archived course details stay read-only until the course is restored', () => {
  const forms = readFileSync(new URL('../src/components/training/entity-forms.tsx', import.meta.url), 'utf8');
  const start = forms.indexOf('export function CourseForm');
  const end = forms.indexOf('export function OfferingForm', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const courseForm = forms.slice(start, end);
  const archivedGuard = courseForm.indexOf("if (item?.status === 'archived') return");
  const editableForm = courseForm.indexOf('<TrainingForm');
  assert.ok(archivedGuard >= 0, 'archived courses need a read-only guard');
  assert.ok(editableForm > archivedGuard, 'the archived guard must run before mounting editable controls');
  assert.match(courseForm, /الدورة مؤرشفة ومحفوظة للقراءة/);
});
