import test from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { parseTrainingChange, toMakkahInput } from '../src/lib/training/validation';
import { validateTrainingInput } from '../src/lib/training/input-validation';
import type { TrainingOffering, TrainingSession } from '../src/lib/training/types';
import { asUser, createDatabase, createUser, userId } from './helpers/database';

const dateKeys = ['starts_at', 'ends_at', 'registration_opens_at', 'registration_closes_at'] as const;
const offering: TrainingOffering = {
  id: userId(90), version: 1, course_id: userId(91), status: 'draft', delivery_mode: 'online', location: '',
  starts_at: '2099-10-01T06:00:45.123456+00:00', ends_at: '2099-10-01T10:00:40.654321+00:00',
  registration_opens_at: '2099-09-01T00:00:15.654321+00:00', registration_closes_at: '2099-10-01T06:00:45.123456+00:00',
  price_halalas: 10000, capacity: 20, attendance_threshold_bps: 8000,
  completion_requirements: 'حضور الدورة التدريبية', currency: 'SAR', occupied_seats: 1, terms_version_id: null,
};
const session: TrainingSession = {
  id: userId(92), version: 1, offering_id: offering.id, title: 'عنوان الجلسة',
  starts_at: offering.starts_at, ends_at: offering.ends_at, active: true,
};
function dateFields(source: TrainingOffering | TrainingSession) {
  return Object.fromEntries(dateKeys.filter(key => key in source).flatMap(key => {
    const original = String(source[key as keyof typeof source]);
    return [[key, toMakkahInput(original)], [`original_${key}`, original]];
  }));
}
function offeringFields(item = offering): Record<string, string> {
  return { entity: 'offering', id: item.id, expected_version: String(item.version), course_id: item.course_id,
    ...dateFields(item), delivery_mode: item.delivery_mode, location: item.location, meeting_url: 'https://zoom.us/j/123456789', price_sar: '100.00',
    capacity: '22', attendance_percent: '80', completion_requirements: item.completion_requirements };
}
function sessionFields(item = session): Record<string, string> {
  return { entity: 'session', id: item.id, expected_version: String(item.version), offering_id: item.offering_id,
    title: 'عنوان الجلسة المعدل', ...dateFields(item), active: String(item.active) };
}
function parsed(fields: Record<string, string>) {
  const form = new FormData();
  Object.entries(fields).forEach(([key, value]) => form.set(key, value));
  const result = parseTrainingChange(form, 'save');
  assert.ok(result.params?.payload, result.error ?? 'Expected valid form payload');
  return { ...result.params, payload: result.params.payload };
}

test('unchanged minute controls preserve all original date precision when saving unrelated fields', () => {
  const capacityChange = parsed(offeringFields());
  assert.equal(capacityChange.payload.capacity, 22);
  for (const key of dateKeys) assert.equal(capacityChange.payload[key], offering[key]);
  const titleChange = parsed(sessionFields());
  assert.equal(titleChange.payload.title, 'عنوان الجلسة المعدل');
  assert.equal(titleChange.payload.starts_at, session.starts_at);
  assert.equal(titleChange.payload.ends_at, session.ends_at);
});

test('an edited date uses the entered minute; create requests and malformed sources do not inherit hidden precision', () => {
  const fields = offeringFields();
  const edited = parsed({ ...fields, ends_at: '2099-10-01T14:00' });
  assert.equal(edited.payload.ends_at, '2099-10-01T11:00:00.000Z');
  assert.equal(edited.payload.starts_at, offering.starts_at);
  const created = parsed({ ...fields, id: '', expected_version: '0' });
  assert.equal(created.payload.starts_at, '2099-10-01T06:00:00.000Z');
  const malformed = parsed({ ...fields, original_ends_at: 'not a timestamp' });
  assert.equal(malformed.payload.ends_at, '2099-10-01T10:00:00.000Z');
});

test('pre-save checks use exact unchanged dates without false containment or adjacent-session conflicts', () => {
  const existing = validateTrainingInput(offeringFields(), { entity: 'offering', creating: false, offering, sessions: [session] });
  assert.deepEqual(existing.errors, {});
  const preceding = { ...session, id: userId(93), starts_at: '2099-10-01T05:00:00Z', ends_at: '2099-10-01T06:00:30Z' };
  const current = validateTrainingInput(sessionFields(), { entity: 'session', creating: false, recordId: session.id, offering, sessions: [session], crossTrainerSessions: [preceding] });
  assert.deepEqual(current.errors, {});
  const changed = validateTrainingInput({ ...sessionFields(), starts_at: '2099-10-01T08:59' }, { entity: 'session', creating: false, recordId: session.id, offering, sessions: [session] });
  assert.match(changed.errors.starts_at, /ضمن مواعيد الدفعة/);
});

test('valid imported dates within one minute remain saveable without weakening changed-date checks', () => {
  const short = { ...session, ends_at: '2099-10-01T06:00:55.654321+00:00' };
  const values = sessionFields(short);
  const context = { entity: 'session' as const, creating: false, recordId: short.id, offering, sessions: [short] };
  const result = validateTrainingInput(values, context);
  assert.deepEqual(result.errors, {});
  for (const key of ['starts_at', 'ends_at']) {
    assert.ok(values[key] >= String(result.bounds[key].min));
    assert.ok(values[key] <= String(result.bounds[key].max));
  }
  const changed = validateTrainingInput({ ...values, ends_at: '2099-10-01T08:59' }, context);
  assert.ok(changed.errors.ends_at);
});

async function save(db: PGlite, fields: Record<string, string>) {
  const input = parsed(fields);
  return (await db.query<{ value: TrainingOffering & TrainingSession }>('select public.training_save($1,$2,$3) as value', [input.entity, JSON.stringify(input.payload), input.expected_version])).rows[0].value;
}

test('occupied offering capacity and session title save through SQL with microseconds intact and guards enforced', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2);
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated date precision administrator']);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(1), 'training_admin', 'Isolated date precision test']);
    const category = await save(db, { entity: 'category', expected_version: '0', name: 'تصنيف الاختبار', slug: 'precision-category', description: '', active: 'true' });
    const course = await save(db, { entity: 'course', expected_version: '0', title: 'اختبار دقة المواعيد', slug: 'date-precision', summary: 'دورة معزولة للتحقق من دقة المواعيد', outcomes: 'مخرج', audience: 'فئة', prerequisites: '', category_id: category.id });
    // Import fixture uses the same authorized SQL mutation path with full source precision.
    const offeringPayload = Object.fromEntries([...dateKeys, 'delivery_mode', 'location', 'price_halalas', 'capacity', 'attendance_threshold_bps', 'completion_requirements'].map(key => [key, offering[key as keyof TrainingOffering]]));
    const imported = (await db.query<{ value: TrainingOffering }>('select public.training_save($1,$2,0) as value', ['offering', JSON.stringify({ ...offeringPayload, course_id: course.id })])).rows[0].value;
    const importedSession = (await db.query<{ value: TrainingSession }>('select public.training_save($1,$2,0) as value', ['session', JSON.stringify({ title: session.title, starts_at: session.starts_at, ends_at: session.ends_at, active: true, offering_id: imported.id })])).rows[0].value;
    await db.exec('reset role;');
    await db.query('insert into public.enrollments(learner_id,offering_id,status) values($1,$2,$3)', [userId(2), imported.id, 'active']);
    await asUser(db, 1, { aal: 'aal2' });
    const workspace = (await db.query<{ value: { offerings: TrainingOffering[] } }>('select public.training_workspace() as value')).rows[0].value;
    const occupied = workspace.offerings.find(item => item.id === imported.id)!;
    assert.equal(occupied.occupied_seats, 1);
    const capacity = await save(db, offeringFields(occupied));
    assert.equal(capacity.capacity, 22);
    for (const key of dateKeys) assert.equal(capacity[key], occupied[key]);
    await assert.rejects(save(db, offeringFields(occupied)), /changed; reload/);
    await assert.rejects(save(db, { ...offeringFields(capacity), original_starts_at: '2099-10-01T06:00:46.123456+00:00' }), /Occupied offering terms/);
    const title = await save(db, sessionFields(importedSession));
    assert.equal(title.title, 'عنوان الجلسة المعدل');
    assert.equal(title.starts_at, importedSession.starts_at);
    assert.equal(title.ends_at, importedSession.ends_at);
    await assert.rejects(save(db, { ...sessionFields(title), starts_at: '2099-10-01T10:00' }), /Occupied offering schedule/);
    await assert.rejects(save(db, { ...sessionFields(title), original_ends_at: '2099-10-01T10:00:41.654321+00:00' }), /Occupied offering schedule/);
    await asUser(db, 2);
    await assert.rejects(save(db, sessionFields(title)), /Training administration access denied/);
    await db.exec('reset role;');
    const exact = (await db.query<{ starts: string; ends: string }>("select to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US') as starts, to_char(ends_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US') as ends from private.training_sessions where id=$1", [title.id])).rows[0];
    assert.equal(exact.starts, '2099-10-01T06:00:45.123456');
    assert.equal(exact.ends, '2099-10-01T10:00:40.654321');
  } finally { await db.close(); }
});
