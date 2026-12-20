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

