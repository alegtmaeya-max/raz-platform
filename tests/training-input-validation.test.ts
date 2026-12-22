import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTrainingInput, type TrainingInputContext } from '../src/lib/training/input-validation';
import { parseTrainingChange, toMakkahInput } from '../src/lib/training/validation';
import type { TrainingCourse, TrainingOffering, TrainingSession, TrainingTrainer } from '../src/lib/training/types';
import { asUser, createDatabase, createUser, makeTrainer, userId } from './helpers/database';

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
    registration_closes_at: '2060-10-01T09:00', delivery_mode: 'online', location: '', meeting_url: 'https://zoom.us/j/123456789', price_sar: '100.00', capacity: '20',
    attendance_percent: '80', completion_requirements: 'حضور الدورة التدريبية', ...overrides,
  };
}
function session(id: string, start: string, end: string, active = true): TrainingSession {
  return { id, version: 1, offering_id: parent.id, title: `جلسة ${id}`, starts_at: start, ends_at: end, active };
}
const offeringContext: TrainingInputContext = { entity: 'offering', creating: false, offering: parent };
const courseValues = { title: 'مهارات القيادة', slug: 'leadership', summary: 'برنامج عملي لتطوير مهارات القيادة', audience: 'مشرفو الفرق', outcomes: 'يقود فريقه بثقة', prerequisites: '', category_id: '00000000-0000-4000-8000-0000000000c1' };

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

test('a closing date that has already passed is refused for a new offering, with the reason; a coherent future draft saves', () => {
  const historical = offeringValues({ starts_at: '2050-10-01T09:00', ends_at: '2050-10-01T13:00', registration_opens_at: '2050-09-01T09:00', registration_closes_at: '2050-10-01T09:00' });
  const result = validateTrainingInput(historical, { entity: 'offering', creating: true }, now);
  assert.match(result.errors.registration_closes_at, /هذا الوقت مضى/);
  assert.match(result.warnings.starts_at ?? '', /هذا الوقت مضى/);
  assert.equal(result.bounds.starts_at.min, '2050-10-01T09:00');
  // An offering already running keeps its past closing when only other fields change.
  const running = validateTrainingInput(historical, { entity: 'offering', creating: false, offering: { ...parent, starts_at: '2050-10-01T06:00:00Z', ends_at: '2050-10-01T10:00:00Z', registration_opens_at: '2050-09-01T06:00:00Z', registration_closes_at: '2050-10-01T06:00:00Z' } }, now);
  assert.equal(running.errors.registration_closes_at, undefined);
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

test('a course needs its category, audience and outcomes from the first save, draft or published', () => {
  const empty = { ...courseValues, audience: '', outcomes: '', category_id: '' };
  const draftCourse = validateTrainingInput(empty, { entity: 'course', creating: true, categories: [] }, now);
  assert.deepEqual(Object.keys(draftCourse.errors).sort(), ['audience', 'category_id', 'outcomes']);
  for (const key of ['audience', 'category_id', 'outcomes']) assert.equal(draftCourse.bounds[key].required, true, key);
  const publishedCourse = validateTrainingInput(empty, { entity: 'course', creating: false, courseStatus: 'published', categories: [] }, now);
  assert.ok(publishedCourse.errors.audience && publishedCourse.errors.category_id && publishedCourse.errors.outcomes);
  const complete = validateTrainingInput(courseValues, { entity: 'course', creating: true }, now);
  assert.deepEqual(complete.errors, {});
  const draftOffering = validateTrainingInput(offeringValues({ delivery_mode: 'in_person', location: '', completion_requirements: '' }), offeringContext, now);
  // An in-person offering needs its place from the first save, draft or not; completion requirements stay optional.
  assert.deepEqual(Object.keys(draftOffering.errors), ['location']);
  assert.equal(draftOffering.bounds.location.required, true);
  assert.equal(draftOffering.warnings.completion_requirements, undefined);
  const publishedOffering = validateTrainingInput(offeringValues({ delivery_mode: 'in_person', location: '', completion_requirements: '' }), { ...offeringContext, offering: { ...parent, status: 'closed' } }, now);
  assert.ok(publishedOffering.errors.location);
  assert.equal(publishedOffering.errors.completion_requirements, undefined, 'completion requirements are optional even for a published offering');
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

test('an existing SQL-valid 300-character specialty remains editable and 301 characters are rejected', () => {
  const values = { display_name: 'اسم المدرب المعدل', specialty: 'ت'.repeat(300), bio: '', active: 'true', user_id: '' };
  const context: TrainingInputContext = { entity: 'trainer', creating: false, recordId: parent.id };
  assert.deepEqual(validateTrainingInput(values, context, now).errors, {});
  const parse = (specialty: string) => {
    const form = new FormData();
    Object.entries({ ...values, specialty, entity: 'trainer', id: parent.id, expected_version: '1' })
      .forEach(([key, value]) => form.set(key, value));
    return parseTrainingChange(form, 'save');
  };
  const valid = parse(values.specialty);
  assert.ok(valid.params && 'payload' in valid.params, valid.error ?? 'Trainer form parsing failed');
  assert.equal(valid.params.payload?.specialty, values.specialty);
  const tooLong = `${values.specialty}ت`;
  assert.ok(validateTrainingInput({ ...values, specialty: tooLong }, context, now).errors.specialty);
  assert.ok(parse(tooLong).error);
});

test('category deactivation is blocked only for its published courses, with recovery on reactivation', () => {
  const values = { name: 'تصنيف التدريب', slug: 'training', description: '', active: 'false' };
  const course: TrainingCourse = { ...courseValues, id: parent.course_id, version: 1, category_id: parent.id, outcomes: [], status: 'published' };
  const context: TrainingInputContext = { entity: 'category', creating: false, recordId: parent.id, courses: [course] };
  assert.match(validateTrainingInput(values, context, now).errors.active, /دورة منشورة/);
  assert.deepEqual(validateTrainingInput({ ...values, active: 'true' }, context, now).errors, {});
  for (const status of ['draft', 'archived'] as const) {
    assert.deepEqual(validateTrainingInput(values, { ...context, courses: [{ ...course, status }] }, now).errors, {});
  }
  assert.deepEqual(validateTrainingInput(values, { ...context, courses: [{ ...course, category_id: parent.course_id }] }, now).errors, {});
});

test('trainer deactivation follows assigned-offering status without forbidding a valid account relink', () => {
  const values = { display_name: 'مدرب التدريب', specialty: '', bio: '', active: 'false', user_id: parent.id };
  const context: TrainingInputContext = { entity: 'trainer', creating: false, recordId: parent.course_id, trainerAccounts: [] };
  // A dormant profile may retain a revoked-role account; the backend checks eligibility only while active.
  assert.deepEqual(validateTrainingInput(values, context, now).errors, {});
  for (const status of ['draft', 'archived'] as const) {
    assert.deepEqual(validateTrainingInput(values, { ...context, assignedOfferings: [{ ...parent, status }] }, now).errors, {});
  }
  for (const status of ['published', 'closed'] as const) {
    assert.match(validateTrainingInput(values, { ...context, assignedOfferings: [{ ...parent, status }] }, now).errors.active, /أزل إسناده/);
    const relink = validateTrainingInput({ ...values, active: 'true' }, { ...context, assignedOfferings: [{ ...parent, status }], trainerAccounts: [{ user_id: parent.id, full_name: 'حساب متاح', email: 'fixture@example.test' }] }, now);
    assert.deepEqual(relink.errors, {});
    assert.deepEqual(validateTrainingInput({ ...values, active: 'true', user_id: '' }, { ...context, assignedOfferings: [{ ...parent, status }] }, now).errors, {});
  }
});

test('linking a trainer account already used by another profile is caught even for inactive profiles', () => {
  const trainer: TrainingTrainer = { id: parent.course_id, version: 1, display_name: 'مدرب', specialty: '', bio: '', active: false, user_id: parent.id };
  const values = { display_name: 'مدرب ثانٍ', specialty: '', bio: '', active: 'false', user_id: parent.id };
  assert.match(validateTrainingInput(values, { entity: 'trainer', creating: true, trainers: [trainer] }, now).errors.user_id, /ملف مدرب آخر/);
  assert.deepEqual(validateTrainingInput(values, { entity: 'trainer', creating: false, recordId: trainer.id, trainers: [trainer] }, now).errors, {});
});

test('assignment removal protects a last active trainer only in published or closed offerings', () => {
  const trainer: TrainingTrainer = { id: parent.course_id, version: 1, display_name: 'مدرب', specialty: '', bio: '', active: true, user_id: userId(77) };
  const values = { trainer_id: trainer.id, enabled: 'false' };
  const context: TrainingInputContext = { entity: 'assignment', creating: false, offering: parent, trainers: [trainer], assignments: [{ offering_id: parent.id, trainer_id: trainer.id, active: true }], sessions: [], offerings: [parent] };
  assert.deepEqual(validateTrainingInput(values, context, now).errors, {});
  for (const status of ['published', 'closed'] as const) {
    assert.match(validateTrainingInput(values, { ...context, offering: { ...parent, status } }, now).errors.trainer_id, /مدرب مفعّل واحد/);
    const alternate = { ...trainer, id: userId(88) };
    const withAlternate = { ...context, offering: { ...parent, status }, trainers: [trainer, alternate], assignments: [...context.assignments!, { offering_id: parent.id, trainer_id: alternate.id, active: true }] };
    assert.deepEqual(validateTrainingInput(values, withAlternate, now).errors, {});
    assert.ok(validateTrainingInput(values, { ...withAlternate, trainers: [trainer, { ...alternate, active: false }] }, now).errors.trainer_id);
  }
});

test('assignment selection checks profile/account eligibility and clears conflicts after changing selection', () => {
  const unavailable: TrainingTrainer = { id: parent.course_id, version: 1, display_name: 'مدرب أول', specialty: '', bio: '', active: true, user_id: parent.id };
  const available = { ...unavailable, id: userId(88), display_name: 'مدرب ثانٍ', user_id: userId(77) };
  const otherOffering = { ...parent, id: userId(89), status: 'published' as const };
  const ownSession = session('own-assignment', parent.starts_at, parent.ends_at);
  const otherSession = { ...session('other-assignment', parent.starts_at, parent.ends_at), offering_id: otherOffering.id };
  const context: TrainingInputContext = { entity: 'assignment', creating: false, offering: parent, trainers: [unavailable, available], trainerAccounts: [], assignments: [{ offering_id: otherOffering.id, trainer_id: unavailable.id, active: true }], offerings: [parent, otherOffering], sessions: [ownSession, otherSession] };
  const values = { trainer_id: unavailable.id, enabled: 'true' };
  assert.match(validateTrainingInput(values, context, now).errors.trainer_id, /حساب هذا المدرب/);
  const eligibleContext = { ...context, trainerAccounts: [parent.id, userId(77)].map((user_id) => ({ user_id, full_name: 'حساب مدرب', email: 'trainer@example.test' })) };
  assert.match(validateTrainingInput(values, eligibleContext, now).errors.trainer_id, /يتعارض الإسناد/);
  assert.deepEqual(validateTrainingInput({ ...values, trainer_id: available.id }, eligibleContext, now).errors, {});
  assert.deepEqual(validateTrainingInput(values, { ...eligibleContext, offerings: [parent, { ...otherOffering, status: 'draft' }] }, now).errors, {});
  const adjacent = { ...otherSession, starts_at: parent.ends_at, ends_at: '2060-10-01T11:00:00Z' };
  assert.deepEqual(validateTrainingInput(values, { ...eligibleContext, sessions: [ownSession, adjacent] }, now).errors, {});
  assert.ok(validateTrainingInput({ ...values, trainer_id: available.id }, { ...eligibleContext, trainers: [{ ...available, active: false }] }, now).errors.trainer_id);
});

test('removing a conflicting assignment is allowed and blank new-session dates do not invent overlap errors', () => {
  const trainer: TrainingTrainer = { id: parent.course_id, version: 1, display_name: 'مدرب', specialty: '', bio: '', active: true, user_id: userId(77) };
  const otherOffering = { ...parent, id: userId(89), status: 'published' as const };
  const own = session('own', parent.starts_at, parent.ends_at);
  const other = { ...session('other', parent.starts_at, parent.ends_at), offering_id: otherOffering.id };
  const context: TrainingInputContext = { entity: 'assignment', creating: false, offering: parent, trainers: [trainer], assignments: [{ offering_id: parent.id, trainer_id: trainer.id, active: true }, { offering_id: otherOffering.id, trainer_id: trainer.id, active: true }], offerings: [parent, otherOffering], sessions: [own, other] };
  assert.deepEqual(validateTrainingInput({ trainer_id: trainer.id, enabled: 'false' }, context, now).errors, {});
  const blank = validateTrainingInput({ title: '', starts_at: '', ends_at: '', active: 'true' }, { entity: 'session', creating: true, offering: parent, sessions: [own] }, now);
  assert.match(blank.errors.starts_at, /حدد تاريخ/);
  assert.match(blank.errors.ends_at, /حدد تاريخ/);
  assert.equal(JSON.stringify(blank.errors).includes('يتداخل'), false);
  assert.equal(blank.bounds.starts_at.min, '2060-10-01T09:00');
  assert.equal(blank.bounds.ends_at.max, '2060-10-01T13:00');
});

test('inactive trainer with a revoked-role account has matching live and database save behavior', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated input validation administrator']);
    await asUser(db, 1, { aal: 'aal2' });
    for (const [id, role] of [[userId(1), 'training_admin'], [userId(2), 'trainer']]) await db.query('select public.admin_set_role($1,$2,true,$3)', [id, role, 'Isolated trainer input validation']);
    const payload = { display_name: 'مدرب الاختبار', specialty: '', bio: '', active: true, user_id: userId(2) };
    const initial = await makeTrainer(db, 2, { display_name: 'مدرب الاختبار' }) as unknown as TrainingTrainer;
    await db.query('select public.admin_set_role($1,$2,false,$3)', [userId(2), 'trainer', 'Isolated revoked trainer role']);
    // Revoking the role deactivates the profile and bumps its version.
    await db.exec('reset role;');
    initial.version = (await db.query<{ version: number }>('select version from private.training_trainers where id=$1', [initial.id])).rows[0].version;
    await asUser(db, 1, { aal: 'aal2' });
    const inactive = { ...payload, id: initial.id, active: false };
    const values = { ...payload, active: 'false' };
    assert.deepEqual(validateTrainingInput(values, { entity: 'trainer', creating: false, recordId: initial.id, trainerAccounts: [] }, now).errors, {});
    const saved = (await db.query<{ result: TrainingTrainer }>('select public.training_save($1,$2,$3) as result', ['trainer', JSON.stringify(inactive), initial.version])).rows[0].result;
    assert.equal(saved.active, false);
    assert.ok(validateTrainingInput({ ...values, active: 'true' }, { entity: 'trainer', creating: false, recordId: initial.id, trainerAccounts: [] }, now).errors.user_id);
    await assert.rejects(db.query('select public.training_save($1,$2,$3)', ['trainer', JSON.stringify({ ...inactive, active: true }), saved.version]), /Linked account requires active verified trainer role/);
  } finally { await db.close(); }
});

test('an online offering needs one allowed meeting link and an in-person one needs a place, from the first save', () => {
  const noLink = validateTrainingInput(offeringValues({ delivery_mode: 'online', meeting_url: '' }), offeringContext, now);
  assert.match(noLink.errors.meeting_url ?? '', /رابط اجتماع/);
  assert.equal(noLink.bounds.meeting_url.required, true);
  const wrongHost = validateTrainingInput(offeringValues({ delivery_mode: 'online', meeting_url: 'https://example.com/room' }), offeringContext, now);
  assert.match(wrongHost.errors.meeting_url ?? '', /غير مقبول/);
  const plainHttp = validateTrainingInput(offeringValues({ delivery_mode: 'online', meeting_url: 'http://zoom.us/j/123456789' }), offeringContext, now);
  assert.ok(plainHttp.errors.meeting_url);
  const good = validateTrainingInput(offeringValues({ delivery_mode: 'online', meeting_url: 'https://zoom.us/j/123456789' }), offeringContext, now);
  assert.equal(good.errors.meeting_url, undefined);
  // The field that does not apply is never required: an in-person offering does not ask for a link, an online one does not ask for a place.
  const inPerson = validateTrainingInput(offeringValues({ delivery_mode: 'in_person', location: 'مكة المكرمة', meeting_url: '' }), offeringContext, now);
  assert.deepEqual(inPerson.errors, {});
  assert.equal(inPerson.bounds.meeting_url.required, false);
  assert.equal(good.bounds.location.required, false);
});
