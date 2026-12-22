import test from 'node:test';
import assert from 'node:assert/strict';
import { trainingAuditDetails } from '../src/lib/access/audit-presentation';

const id = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';

test('training audit shows only safe known fields and links only for training administrators', () => {
  const details = { entity_id: id, previous_version: 1, version: 2, previous_status: 'draft', status: 'published', payload: { email: 'private@example.test' }, reason: 'hidden', href: 'https://malicious.test' };
  const allowed = trainingAuditDetails('training.course.transition', details, true);
  assert.deepEqual(allowed, [
    { label: 'السجل', value: 'الدورة' },
    { label: 'معرف الدورة', value: id, href: `/admin/training/courses/${id}` },
    { label: 'الإصدار', value: '2 (السابق 1)' },
    { label: 'الحالة', value: 'من غير منشورة إلى منشورة' },
  ]);
  const restricted = trainingAuditDetails('training.course.transition', details, false);
  assert.ok(restricted.every((item) => item.href === undefined));
  assert.equal(restricted.find((item) => item.label === 'معرف الدورة')?.value, id);
  assert.doesNotMatch(JSON.stringify(allowed), /private@example|malicious|hidden|payload/);
});

test('audit assignment identifies both records without inventing unsupported trainer/session routes', () => {
  const assigned = trainingAuditDetails('training.trainer.assign', { offering_id: id, trainer_id: otherId, version: 4, previous_version: 3 }, true);
  assert.equal(assigned.find((item) => item.label === 'معرف الدفعة')?.href, `/admin/training/offerings/${id}`);
  assert.deepEqual(assigned.find((item) => item.label === 'معرف المدرب'), { label: 'معرف المدرب', value: otherId });
  const session = trainingAuditDetails('training.session.update', { entity_id: id, offering_id: otherId }, true);
  assert.ok(session.every((item) => item.href === undefined));
  assert.equal(session.find((item) => item.label === 'معرف الجلسة')?.value, id);
});

test('audit presentation rejects arbitrary IDs, statuses, versions, events and non-object payloads', () => {
  for (const payload of [null, undefined, 'secret', [], 1]) assert.deepEqual(trainingAuditDetails('training.course.update', payload, true), []);
  for (const action of ['training.users.update', 'training.course.delete', 'training.session.transition', 'training.course.update.secret', 'roles.grant']) {
    assert.deepEqual(trainingAuditDetails(action, { entity_id: id, version: 2 }, true), []);
  }
  const malformed = trainingAuditDetails('training.course.update', { entity_id: '../accounts', version: '2', previous_status: 'draft', status: 'unexpected', payload: 'secret' }, true);
  assert.deepEqual(malformed, [{ label: 'السجل', value: 'الدورة' }]);
  for (const version of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(trainingAuditDetails('training.category.create', { entity_id: 'bad', version }, true), [{ label: 'السجل', value: 'التصنيف' }]);
  }
});


test('audit presentation translates only allowlisted changed field names and ignores stored values', () => {
  const details = {
    entity_id: id,
    previous_version: 4,
    version: 5,
    changed_fields: ['summary', 'title', 'email', 'title', 7],
    changes: { email: { before: 'private@example.test', after: 'leak@example.test' } },
  };
  const rendered = trainingAuditDetails('training.course.update', details, true);
  assert.deepEqual(rendered.find((item) => item.label === 'الحقول المتغيرة'), {
    label: 'الحقول المتغيرة',
    value: 'الملخص، العنوان',
  });
  assert.doesNotMatch(JSON.stringify(rendered), /private@example|leak@example|email|changes/);
});


test('audit shows names instead of IDs when names are given, and says so when a record is gone', () => {
  const names = { course: new Map([[id, 'أساسيات القيادة الإدارية']]), offering: new Map<string, string>() };
  const shown = trainingAuditDetails('training.offering.create', { entity_id: otherId, version: 1 }, true, names);
  assert.deepEqual(shown.find((item) => item.label === 'الدفعة'), { label: 'الدفعة', value: 'غير متاح (محذوف أو خارج صلاحيتك)' });
  const course = trainingAuditDetails('training.course.update', { entity_id: id }, true, names);
  assert.deepEqual(course.find((item) => item.label === 'الدورة'), { label: 'الدورة', value: 'أساسيات القيادة الإدارية', href: `/admin/training/courses/${id}` });
  for (const item of [...shown, ...course]) assert.ok(!item.value.includes(id) && !item.value.includes(otherId));
});

test('a deleted course or offering is described from its snapshot, never by ID', () => {
  const names = { course: new Map([[id, 'دورة قائمة']]) };
  const course = trainingAuditDetails('training.course.deleted', { entity_id: otherId, snapshot: { title: 'تجربة واجهة' }, offerings_deleted: 2 }, true, names);
  assert.deepEqual(course, [{ label: 'الدورة المحذوفة', value: 'تجربة واجهة' }, { label: 'دفعات حُذفت معها', value: '2' }]);
  const offering = trainingAuditDetails('training.offering.deleted', { entity_id: otherId, course_id: id, snapshot: { starts_at: '2027-01-10T07:00:00+00:00' } }, true, names);
  assert.equal(offering[0].value, 'دورة قائمة');
  assert.equal(offering[1].label, 'بداية الدفعة المحذوفة');
  assert.ok(offering.every((item) => !item.value.includes(otherId)));
});
