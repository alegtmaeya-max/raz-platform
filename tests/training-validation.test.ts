import test from 'node:test';
import assert from 'node:assert/strict';
import { decimalHundredths, fromMakkahInput, toMakkahInput, parseTrainingChange } from '../src/lib/training/validation';

test('training money parsing preserves exact halalas and rejects rounding, exponents and negative prices', () => {
  assert.equal(decimalHundredths('١٩٩٫٩٩'), 19999);
  assert.equal(decimalHundredths('0.29'), 29);
  assert.equal(decimalHundredths('10.1'), 1010);
  for (const value of ['1.001', '-1', '1e3', 'Infinity', '', '1,000', '9007199254740991']) assert.equal(decimalHundredths(value), null);
  assert.equal(decimalHundredths('100.01', 10000), null);
});
test('training dates convert Riyadh civil time independently of host timezone and reject rollover', () => {
  assert.equal(fromMakkahInput('2026-10-01T00:30'), '2026-09-30T21:30:00.000Z');
  assert.equal(toMakkahInput('2026-09-30T21:30:00Z'), '2026-10-01T00:30');
  for (const value of ['2026-02-30T09:00', '2026-01-01T24:00', '2026-02-01T09:60', '2026-01-01', '2026-01-01T09:00Z']) assert.equal(fromMakkahInput(value), null);
});
test('training submission keeps create/update versions consistent and rejects malformed ownership references', () => {
  const form = new FormData();
  Object.entries({ entity: 'category', name: 'التطوير المهني', slug: 'career', description: '', active: 'true', expected_version: '0', reason: 'تصنيف برامج التدريب' }).forEach(([k,v]) => form.set(k,v));
  const created = parseTrainingChange(form, 'save');
  assert.ok(created.params); assert.equal(created.error, undefined);
  form.set('id', '00000000-0000-4000-8000-000000000001');
  assert.ok(parseTrainingChange(form, 'save').error);
  form.set('expected_version', '1'); assert.ok(parseTrainingChange(form, 'save').params);
  form.set('id', 'tampered'); assert.ok(parseTrainingChange(form, 'save').error);
  form.delete('id'); form.set('expected_version', '0'); form.set('active', 'yes'); assert.ok(parseTrainingChange(form, 'save').error);
});

function trainingForm(fields: Record<string, string>) {
  const form = new FormData();
  Object.entries(fields).forEach(([key, value]) => form.set(key, value));
  return form;
}
test('Arabic course creation needs no manual URL or reason; editing never silently replaces a URL', () => {
  const form = trainingForm({ entity: 'course', expected_version: '0', title: 'مهارات التدريب', summary: 'برنامج تطوير مهارات التدريب والتواصل', outcomes: 'مهارة التدريب', audience: 'المدربون الجدد', prerequisites: '', category_id: '00000000-0000-4000-8000-0000000000c1' });
  const result = parseTrainingChange(form, 'save');
  assert.ok(result.params?.payload, result.error ?? 'Course parsing failed');
  assert.match(String(result.params.payload.slug), /^course-[a-f0-9]{16}$/);
  assert.equal('reason' in result.params, false);
  form.set('id', '00000000-0000-4000-8000-000000000001'); form.set('expected_version', '2');
  assert.match(parseTrainingChange(form, 'save').error ?? '', /الرابط/);
  form.set('slug', 'existing-course');
  const edit = parseTrainingChange(form, 'save');
  assert.ok(edit.params?.payload);
  assert.equal(edit.params.payload.slug, 'existing-course');
});
test('registration defaults apply only on creation and never erase existing edited windows', () => {
  const form = trainingForm({ entity: 'offering', expected_version: '0', course_id: '00000000-0000-4000-8000-000000000001', starts_at: '2060-10-01T09:00', ends_at: '2060-10-01T13:00', delivery_mode: 'online', location: '', meeting_url: 'https://zoom.us/j/123456789', price_sar: '0', capacity: '20', attendance_percent: '80', completion_requirements: '' });
  const now = new Date('2060-09-01T10:15:47Z');
  const created = parseTrainingChange(form, 'save', now);
  assert.ok(created.params?.payload, created.error ?? 'Offering creation failed');
  assert.equal(created.params.payload.registration_opens_at, '2060-09-01T10:15:00.000Z');
  assert.equal(created.params.payload.registration_closes_at, '2060-10-01T06:00:00.000Z');
  form.set('id', '00000000-0000-4000-8000-000000000002'); form.set('expected_version', '3');
  assert.ok(parseTrainingChange(form, 'save', now).error);
  form.set('registration_opens_at', '2060-09-02T09:00'); form.set('registration_closes_at', '2060-09-20T17:00');
  const edited = parseTrainingChange(form, 'save', now);
  assert.ok(edited.params?.payload, edited.error ?? 'Offering editing failed');
  assert.equal(edited.params.payload.registration_opens_at, '2060-09-02T06:00:00.000Z');
  assert.equal(edited.params.payload.registration_closes_at, '2060-09-20T14:00:00.000Z');
});
test('one-step publication and routine assignments need no reason and retain concurrency guards', () => {
  const form = trainingForm({ offering_id: '00000000-0000-4000-8000-000000000001', expected_version: '4', expected_course_version: '3' });
  assert.deepEqual(parseTrainingChange(form, 'publish').params, { offering_id: '00000000-0000-4000-8000-000000000001', expected_version: 4, expected_course_version: 3 });
  form.delete('expected_course_version'); assert.ok(parseTrainingChange(form, 'publish').error);
  form.set('trainer_id', '00000000-0000-4000-8000-000000000002'); form.set('enabled', 'true');
  const assignment = parseTrainingChange(form, 'assign');
  assert.ok(assignment.params); assert.equal('reason' in assignment.params, false);
});

const offeringFormWith = (extra: Record<string, string>) => trainingForm({ entity: 'offering', expected_version: '0', course_id: '00000000-0000-4000-8000-000000000001', starts_at: '2060-10-01T09:00', ends_at: '2060-10-01T13:00', delivery_mode: 'online', location: '', meeting_url: 'https://zoom.us/j/123456789', price_sar: '0', capacity: '20', attendance_percent: '80', completion_requirements: '', ...extra });
test('the server parser asks for a meeting link when online and a place when in person, and builds one create call', () => {
  const now = new Date('2060-09-01T10:15:47Z');
  assert.match(parseTrainingChange(offeringFormWith({ meeting_url: '' }), 'save', now).error ?? '', /رابط اجتماع/);
  assert.match(parseTrainingChange(offeringFormWith({ meeting_url: 'https://example.com/room' }), 'save', now).error ?? '', /غير مقبول/);
  assert.match(parseTrainingChange(offeringFormWith({ delivery_mode: 'in_person', location: '  ' }), 'save', now).error ?? '', /مقر التدريب/);
  const trainer = '00000000-0000-4000-8000-0000000000aa';
  const online = parseTrainingChange(offeringFormWith({ location: 'stale place', trainer_id: trainer }), 'save', now);
  assert.equal(online.error, undefined);
  assert.deepEqual(online.createParams && { link: online.createParams.link, trainer: online.createParams.target_trainer, location: (online.createParams.payload as { location: string }).location }, { link: 'https://zoom.us/j/123456789', trainer, location: '' });
  const inPerson = parseTrainingChange(offeringFormWith({ delivery_mode: 'in_person', location: 'مكة المكرمة', meeting_url: 'https://zoom.us/j/123456789' }), 'save', now);
  assert.equal(inPerson.createParams?.link, null);
  assert.equal((inPerson.createParams?.payload as { location: string }).location, 'مكة المكرمة');
  assert.equal(inPerson.createParams?.target_trainer, null);
});
test('editing an offering keeps the link for a separate save and never makes a create call', () => {
  const now = new Date('2060-09-01T10:15:47Z');
  const id = '00000000-0000-4000-8000-0000000000bb';
  const edited = parseTrainingChange(offeringFormWith({ id, expected_version: '3', starts_at: '2060-10-01T09:00', original_starts_at: '2060-10-01T09:00', original_ends_at: '2060-10-01T13:00', registration_opens_at: '2060-09-01T09:00', original_registration_opens_at: '2060-09-01T09:00', registration_closes_at: '2060-10-01T09:00', original_registration_closes_at: '2060-10-01T09:00', open_now: 'false', close_at_start: 'false' }), 'save', now);
  assert.equal(edited.error, undefined);
  assert.equal(edited.createParams, undefined);
  assert.equal(edited.meetingLink, 'https://zoom.us/j/123456789');
});
