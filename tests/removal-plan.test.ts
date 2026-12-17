import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describePlan, itemLabel, parsePlan, type RemovalPlan } from '../src/lib/removal/plan';

const id = '11111111-1111-4111-8111-111111111111';
const plan = (over: Partial<RemovalPlan>): RemovalPlan => ({ entity: 'course', id, version: 3, action: 'delete', blockers: [], refusals: [], will_remove: [], will_archive: [], ...over });

test('a malformed plan is rejected, so the dialog never invents what will happen', () => {
  assert.equal(parsePlan(null), null);
  assert.equal(parsePlan({ id, version: 1, action: 'explode', blockers: [], refusals: [], will_remove: [], will_archive: [] }), null);
  assert.equal(parsePlan({ id, version: 1, action: 'delete', blockers: [{ key: 1 }], refusals: [], will_remove: [], will_archive: [] }), null);
  assert.equal(parsePlan({ id, version: 'x', action: 'delete', blockers: [], refusals: [], will_remove: [], will_archive: [] }), null);
  assert.ok(parsePlan(plan({})));
});

test('delete: says it is final, lists what goes with it, and the confirm button is the danger one', () => {
  const d = describePlan(plan({ will_remove: [{ key: 'offerings', count: 2 }, { key: 'sessions', count: 5 }] }));
  assert.equal(d.confirm?.variant, 'danger'); assert.equal(d.confirm?.label, 'حذف نهائي');
  assert.match(d.lead, /نهائيًا/); assert.match(d.effects[0], /دفعتان/); assert.match(d.effects[0], /٥ جلسات/);
});

test('archive: explains why, what is archived together, and offers the secondary button', () => {
  const d = describePlan(plan({ action: 'archive', blockers: [{ key: 'offerings_not_deletable', count: 1 }, { key: 'certificate_settings', count: 1 }], will_archive: [{ key: 'course', count: 1 }, { key: 'offerings', count: 2 }] }));
  assert.equal(d.confirm?.variant, 'secondary'); assert.match(d.lead, /سيُؤرشف/);
  assert.deepEqual(d.because, ['دفعة واحدة مرتبطة ببيانات', 'إعدادات شهادة محفوظة']);
  assert.match(d.effects[0], /الدورة نفسها، دفعتان/);
});

test('refusal: no confirm button, and the reason is stated', () => {
  const d = describePlan(plan({ action: 'refuse', refusals: [{ key: 'running_with_learners', count: 1 }] }));
  assert.equal(d.confirm, null); assert.match(d.lead, /جارية/); assert.deepEqual(d.because, ['دفعة واحدة جارية فيها متدربون']);
  assert.match(describePlan(plan({ entity: 'user', action: 'refuse', refusals: [{ key: 'self', count: 1 }] })).lead, /حسابك/);
});

test('close: the learners keep what they submitted', () => {
  const d = describePlan(plan({ entity: 'assignment', action: 'close', blockers: [{ key: 'submissions', count: 4 }] }));
  assert.match(d.lead, /ما سلّمه المتدربون/); assert.equal(d.confirm?.label, 'إغلاق'); assert.deepEqual(d.because, ['٤ تسليم']);
});

test('accounts: a blocker found automatically in any table is worded, and an unknown table still shows a count', () => {
  assert.equal(itemLabel({ key: 'public.enrollments.learner_id', count: 12 }), '١٢ من تسجيلات');
  assert.equal(itemLabel({ key: 'private.future_feature.user_id', count: 2 }), '٢ سجل مرتبط');
  const d = describePlan(plan({ entity: 'user', action: 'archive', blockers: [{ key: 'public.enrollments.learner_id', count: 1 }] }));
  assert.match(d.lead, /اسمه في السجلات والشهادات/);
});

test('a long list of reasons stays short', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ key: `private.t${i}.user_id`, count: 1 }));
  const d = describePlan(plan({ entity: 'user', action: 'archive', blockers: many }));
  assert.equal(d.because.length, 5); assert.match(d.because[4], /أنواع أخرى/);
});
