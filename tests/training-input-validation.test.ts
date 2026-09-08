import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTrainingInput, type TrainingInputContext } from '../src/lib/training/input-validation';
import { parseTrainingChange, toMakkahInput } from '../src/lib/training/validation';
import type { TrainingOffering, TrainingSession } from '../src/lib/training/types';

const now = Date.parse('2060-09-01T09:15:45Z');
const parent: TrainingOffering = {
  id: '81817b32-4ebe-4a86-be94-c83980682336', version: 1,
  course_id: '81817b32-4ebe-4a86-be94-c83980682337', starts_at: '2060-10-01T06:00:00Z', ends_at: '2060-10-01T10:00:00Z',
  registration_opens_at: '2060-09-01T00:00:00Z', registration_closes_at: '2060-10-01T06:00:00Z', delivery_mode: 'online',
  location: '', price_halalas: 10000, capacity: 20, attendance_threshold_bps: 8000, completion_requirements: 'حضور الدورة التدريبية',
  currency: 'SAR', status: 'draft', occupied_seats: 0, terms_version_id: null,
};
function offeringValues(overrides: Record<string, string> = {}) {
  return {
    starts_at: '2060-10-01T09:00', ends_at: '2060-10-01T13:00', registration_opens_at: '2060-09-01T03:00',
    registration_closes_at: '2060-10-01T09:00', delivery_mode: 'online', location: '', price_sar: '100.00', capacity: '20',
    attendance_percent: '80', completion_requirements: 'حضور الدورة التدريبية', ...overrides,
  };
}
function session(id: string, start: string, end: string, active = true): TrainingSession {
  return { id, version: 1, offering_id: parent.id, title: `جلسة ${id}`, starts_at: start, ends_at: end, active };
}
const offeringContext: TrainingInputContext = { entity: 'offering', creating: false, offering: parent };
const courseValues = { title: 'مهارات القيادة', slug: 'leadership', summary: 'برنامج عملي لتطوير مهارات القيادة', audience: '', outcomes: '', prerequisites: '', category_id: '' };

test('offering registration errors and native date bounds update before a save attempt', () => {
  const invalid = validateTrainingInput(offeringValues({ registration_closes_at: '2060-10-01T10:00' }), offeringContext, now);
  assert.match(invalid.errors.registration_closes_at, /بداية الدفعة/);
  assert.match(invalid.errors.starts_at, /إغلاق التسجيل/);
  assert.equal(invalid.bounds.registration_closes_at.max, '2060-10-01T09:00');
  assert.equal(invalid.bounds.starts_at.min, '2060-10-01T10:00');
  const fixed = validateTrainingInput(offeringValues(), offeringContext, now);
  assert.deepEqual(fixed.errors, {});
  assert.equal(fixed.bounds.ends_at.min, '2060-10-01T09:01');
  assert.equal(fixed.bounds.registration_opens_at.max, '2060-10-01T08:59');
});

test('registration opening must precede closing strictly, while closing at training start is allowed', () => {
  const invalid = validateTrainingInput(offeringValues({ registration_opens_at: '2060-10-01T09:00' }), offeringContext, now);
  assert.ok(invalid.errors.registration_opens_at);
  assert.ok(invalid.errors.registration_closes_at);
  const fixed = validateTrainingInput(offeringValues({ registration_opens_at: '2060-10-01T08:59' }), offeringContext, now);
  assert.deepEqual(fixed.errors, {});
});

test('new blank registration fields use the same minute-rounded defaults as the server parser', () => {
  const values = offeringValues({ registration_opens_at: '', registration_closes_at: '' });
  const result = validateTrainingInput(values, { entity: 'offering', creating: true }, now);
  assert.deepEqual(result.errors, {});
  assert.equal(result.bounds.starts_at.min, '2060-09-01T12:16');
  assert.equal(result.bounds.registration_opens_at.required, false);
  assert.equal(result.bounds.registration_closes_at.required, false);
  const form = new FormData();
  Object.entries({ entity: 'offering', expected_version: '0', course_id: parent.course_id, ...values }).forEach(([key, val]) => form.set(key, val));
  const parsed = parseTrainingChange(form, 'save', new Date(now));
  const payload = parsed.params && 'payload' in parsed.params ? parsed.params.payload : undefined;
  assert.ok(payload, parsed.error ?? 'Expected parsed offering fields.');
  assert.equal(payload.registration_opens_at, '2060-09-01T09:15:00.000Z');
  assert.equal(payload.registration_closes_at, '2060-10-01T06:00:00.000Z');
  const invalid = validateTrainingInput({ ...values, starts_at: '2060-09-01T12:15' }, { entity: 'offering', creating: true }, now);
  assert.ok(invalid.errors.starts_at);
  assert.ok(invalid.errors.registration_closes_at);
});

test('past but coherent draft dates stay saveable with a publication warning', () => {
  const historical = offeringValues({ starts_at: '2050-10-01T09:00', ends_at: '2050-10-01T13:00', registration_opens_at: '2050-09-01T09:00', registration_closes_at: '2050-10-01T09:00' });
  const result = validateTrainingInput(historical, { entity: 'offering', creating: true }, now);
  assert.deepEqual(result.errors, {});
  assert.match(result.warnings.starts_at, /يمكنك حفظ المسودة/);
  assert.match(result.warnings.registration_closes_at, /قادمًا/);
  assert.equal(result.bounds.starts_at.min, '2050-10-01T09:00');
  const malformed = validateTrainingInput(offeringValues({ starts_at: '2060-02-30T09:00' }), offeringContext, now);
  assert.ok(malformed.errors.starts_at);
  const outOfRange = validateTrainingInput(offeringValues({ ends_at: '2201-01-01T09:00' }), offeringContext, now);
  assert.ok(outOfRange.errors.ends_at);
});

test('changing offering dates cannot strand active sessions; cancelled sessions impose no bounds', () => {
  const sessions = [session('a', '2060-10-01T06:00:00Z', '2060-10-01T08:00:00Z'), session('cancelled', '2050-01-01T00:00:00Z', '2070-01-01T01:00:00Z', false)];
  const result = validateTrainingInput(offeringValues({ starts_at: '2060-10-01T10:00', ends_at: '2060-10-01T10:30' }), { ...offeringContext, sessions }, now);
  assert.match(result.errors.starts_at, /جلسة تبدأ/);
  assert.match(result.errors.ends_at, /جلسة تنتهي/);
  assert.equal(result.bounds.starts_at.max, '2060-10-01T09:00');
  assert.equal(result.bounds.ends_at.min, '2060-10-01T11:00');
});

test('session date validation permits adjacency and self-edits but rejects overlap and out-of-parent dates', () => {
  const sessions = [session('own', '2060-10-01T06:00:00Z', '2060-10-01T07:00:00Z'), session('next', '2060-10-01T07:00:00Z', '2060-10-01T08:00:00Z')];
  const context: TrainingInputContext = { entity: 'session', creating: false, recordId: 'own', offering: parent, sessions };
  const values = { title: 'الجلسة الأولى', starts_at: '2060-10-01T09:00', ends_at: '2060-10-01T10:00', active: 'true' };
  assert.deepEqual(validateTrainingInput(values, context, now).errors, {});
  const overlap = validateTrainingInput({ ...values, ends_at: '2060-10-01T10:01' }, context, now);
  assert.match(overlap.errors.ends_at, /يتداخل/);
  const outside = validateTrainingInput({ ...values, starts_at: '2060-10-01T08:59' }, context, now);
  assert.match(outside.errors.starts_at, /ضمن مواعيد الدفعة/);
  assert.equal(outside.bounds.starts_at.min, '2060-10-01T09:00');
  assert.equal(outside.bounds.ends_at.max, '2060-10-01T13:00');
});

test('cancelled session edits are not blocked by parent date limits, but a last published session cannot be cancelled', () => {
  const values = { title: 'جلسة ملغاة', starts_at: '2050-10-01T09:00', ends_at: '2050-10-01T10:00', active: 'false' };
  const context: TrainingInputContext = { entity: 'session', creating: false, recordId: 'own', offering: parent, sessions: [] };
  const cancelled = validateTrainingInput(values, context, now);
  assert.deepEqual(cancelled.errors, {});
  assert.equal(cancelled.bounds.starts_at.min, '2000-01-01T00:00');
  assert.equal(cancelled.bounds.ends_at.max, '2200-12-31T23:59');
  const last = validateTrainingInput(values, { ...context, offering: { ...parent, status: 'published' }, sessions: [session('own', parent.starts_at, parent.ends_at)] }, now);
  assert.match(last.errors.active, /آخر جلسة/);
});

test('assigned trainer schedule conflict is detected while entering a session', () => {
  const values = { title: 'جلسة جديدة', starts_at: '2060-10-01T09:00', ends_at: '2060-10-01T10:00', active: 'true' };
  const external = { ...session('external', '2060-10-01T06:30:00Z', '2060-10-01T07:30:00Z'), offering_id: 'other-offering' };
  const result = validateTrainingInput(values, { entity: 'session', creating: true, offering: parent, sessions: [], crossTrainerSessions: [external] }, now);
  assert.match(result.errors.starts_at, /المدرب مسند/);
});

test('numeric input validates Arabic digits, exact money precision, attendance and occupied-seat minimum', () => {
  const context = { ...offeringContext, occupiedSeats: 12 };
  const valid = validateTrainingInput(offeringValues({ capacity: '١٢', price_sar: '١٩٩٫٩٩', attendance_percent: '٨٠٫٥٠' }), context, now);
  assert.deepEqual(valid.errors, {});
  assert.equal(valid.bounds.capacity.min, 12);
  const invalid = validateTrainingInput(offeringValues({ capacity: '11', price_sar: '99.999', attendance_percent: '100.01' }), context, now);
  assert.ok(invalid.errors.capacity);
  assert.ok(invalid.errors.price_sar);
  assert.ok(invalid.errors.attendance_percent);
  assert.ok(validateTrainingInput(offeringValues({ capacity: '1.5' }), offeringContext, now).errors.capacity);
  assert.ok(validateTrainingInput(offeringValues({ price_sar: '21474836.48' }), offeringContext, now).errors.price_sar);
  assert.ok(validateTrainingInput(offeringValues({ capacity: '2147483648' }), offeringContext, now).errors.capacity);
});

test('draft publication prerequisites warn immediately while already published records enforce them', () => {
  const draftCourse = validateTrainingInput(courseValues, { entity: 'course', creating: true, categories: [] }, now);
  assert.deepEqual(draftCourse.errors, {});
  assert.deepEqual(Object.keys(draftCourse.warnings).sort(), ['audience', 'category_id', 'outcomes']);
  const publishedCourse = validateTrainingInput(courseValues, { entity: 'course', creating: false, courseStatus: 'published', categories: [] }, now);
  assert.ok(publishedCourse.errors.audience && publishedCourse.errors.category_id && publishedCourse.errors.outcomes);
  const draftOffering = validateTrainingInput(offeringValues({ delivery_mode: 'in_person', location: '', completion_requirements: '' }), offeringContext, now);
  assert.deepEqual(draftOffering.errors, {});
  assert.ok(draftOffering.warnings.location && draftOffering.warnings.completion_requirements);
  const publishedOffering = validateTrainingInput(offeringValues({ delivery_mode: 'in_person', location: '', completion_requirements: '' }), { ...offeringContext, offering: { ...parent, status: 'closed' } }, now);
  assert.ok(publishedOffering.errors.location && publishedOffering.errors.completion_requirements);
  assert.equal(publishedOffering.bounds.location.required, true);
});

test('slug and text checks are immediate, preserving automatic new links and current edit requirements', () => {
  assert.deepEqual(validateTrainingInput({ ...courseValues, slug: '' }, { entity: 'course', creating: true }, now).errors, {});
  assert.ok(validateTrainingInput({ ...courseValues, slug: '' }, { entity: 'course', creating: false }, now).errors.slug);
  assert.ok(validateTrainingInput({ ...courseValues, slug: 'Invalid Link' }, { entity: 'course', creating: true }, now).errors.slug);
  assert.ok(validateTrainingInput({ ...courseValues, title: 'أب', summary: 'قصير' }, { entity: 'course', creating: true }, now).errors.title);
  assert.ok(validateTrainingInput({ ...courseValues, outcomes: Array(31).fill('مخرج').join('\n') }, { entity: 'course', creating: true }, now).errors.outcomes);
  assert.ok(validateTrainingInput({ ...courseValues, outcomes: 'م'.repeat(501) }, { entity: 'course', creating: true }, now).errors.outcomes);
  const inactive = validateTrainingInput({ ...courseValues, category_id: parent.course_id }, { entity: 'course', creating: false, courseStatus: 'published', categories: [{ id: parent.course_id, version: 1, name: 'تصنيف', slug: 'category', description: '', active: false }] }, now);
  assert.ok(inactive.errors.category_id);
});

test('a formerly linked trainer account is flagged before saving rather than silently retained', () => {
  const values = { display_name: 'اسم المدرب', specialty: '', bio: '', active: 'true', user_id: parent.id };
  const unavailable = validateTrainingInput(values, { entity: 'trainer', creating: false, trainerAccounts: [] }, now);
  assert.ok(unavailable.errors.user_id);
  assert.deepEqual(validateTrainingInput({ ...values, user_id: '' }, { entity: 'trainer', creating: false, trainerAccounts: [] }, now).errors, {});
  assert.equal(toMakkahInput(parent.starts_at), '2060-10-01T09:00');
});
