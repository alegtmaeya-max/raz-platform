import test from 'node:test';
import assert from 'node:assert/strict';
import { addMinutes, followEnd, formatDateArabic, nowMakkahLine, pastTimeNote, plausibleLocal } from '../src/lib/training/schedule-rules';
import { parseTrainingChange } from '../src/lib/training/validation';
import { validateTrainingInput } from '../src/lib/training/input-validation';
import { asUser, createDatabase, createUser, makeTrainer, userId } from './helpers/database';

// Wednesday 9 December 2026, 2:29 PM in Makkah.
const now = Date.parse('2026-12-09T11:29:00Z');

test('the date readout is unambiguous, the clock line names Makkah time, and a passed time is explained', () => {
  assert.equal(formatDateArabic('2026-12-09T09:00'), 'الأربعاء 9 ديسمبر 2026');
  assert.equal(nowMakkahLine(now), 'الوقت الآن بتوقيت مكة: الأربعاء 2:29 م');
  assert.equal(pastTimeNote('2026-12-09T09:00', now), 'هذا الوقت مضى (اليوم 9:00 ص، قبل 5 ساعات)');
  assert.equal(pastTimeNote('2026-12-08T09:00', now), 'هذا الوقت مضى (أمس 9:00 ص، قبل يوم)');
  assert.equal(pastTimeNote('2026-12-10T09:00', now), '', 'a future time has no note');
  assert.equal(pastTimeNote('not a date', now), '');
});

test('a half-typed year never moves the end: typing 2099 digit by digit and changing the date twice leave the end after the start', () => {
  assert.equal(plausibleLocal('0002-10-12T09:00'), false);
  assert.equal(plausibleLocal('0209-10-12T09:00'), false);
  assert.equal(plausibleLocal('2099-10-12T09:00'), true);
  assert.equal(followEnd('2099-10-12T09:00', '0001-10-12T09:00', '2099-10-12T10:00', false), '2099-10-12T10:00');
  // The previous start was a half-typed year: the end is rebuilt from the new start, one hour later.
  assert.equal(followEnd('0001-10-12T09:00', '2099-12-20T13:00', '2099-10-12T14:00', false), '2099-12-20T14:00');
  // A normal move keeps the duration; an end set by hand is left alone.
  assert.equal(followEnd('2099-12-20T13:00', '2099-12-21T13:00', '2099-12-20T15:00', false), '2099-12-21T15:00');
  assert.equal(followEnd('2099-12-20T13:00', '2099-12-21T13:00', '2099-12-20T15:00', true), '2099-12-20T15:00');
  assert.equal(addMinutes('2099-12-21T13:00', 60), '2099-12-21T14:00');
});

function offeringForm(overrides: Record<string, string> = {}) {
  const form = new FormData();
  Object.entries({
    entity: 'offering', expected_version: '0', course_id: '81817b32-4ebe-4a86-be94-c83980682337', starts_at: '2026-12-10T09:00', ends_at: '2026-12-10T13:00',
    delivery_mode: 'online', location: '', meeting_url: 'https://zoom.us/j/123456789', price_sar: '0', capacity: '20', attendance_percent: '80', completion_requirements: '', ...overrides,
  }).forEach(([key, value]) => form.set(key, value));
  return form;
}

test('closing follows the start on the server even when the form carries a stale closing date', () => {
  const result = parseTrainingChange(offeringForm({ open_now: 'true', close_at_start: 'true', registration_opens_at: '2026-12-06T14:15', registration_closes_at: '2026-12-09T09:00' }), 'save', new Date(now));
  assert.ok(result.params && 'payload' in result.params, result.error ?? 'parse failed');
  const payload = result.params.payload as Record<string, string>;
  assert.equal(Date.parse(payload.registration_closes_at), Date.parse(payload.starts_at), 'closing equals the final start');
  assert.equal(Date.parse(payload.registration_opens_at), Math.floor(now / 60000) * 60000, 'opening is the moment of saving');
});

test('a closing that has already passed is refused for a new offering, with the reason', () => {
  const past = parseTrainingChange(offeringForm({ starts_at: '2026-12-09T09:00', ends_at: '2026-12-09T12:00', close_at_start: 'true', open_now: 'true' }), 'save', new Date(now));
  assert.match(past.error ?? '', /هذا الوقت مضى \(اليوم 9:00 ص، قبل 5 ساعات\)/);
  const custom = parseTrainingChange(offeringForm({ close_at_start: 'false', open_now: 'false', registration_opens_at: '2026-12-01T09:00', registration_closes_at: '2026-12-09T09:00' }), 'save', new Date(now));
  assert.match(custom.error ?? '', /مضى/);
  const fine = parseTrainingChange(offeringForm({ close_at_start: 'false', open_now: 'true', registration_closes_at: '2026-12-09T20:00' }), 'save', new Date(now));
  assert.equal(fine.error, undefined);
});

test('the form validation shows the same refusal and warning while typing, and derives the two dates when the boxes are on', () => {
  const values = { starts_at: '2026-12-09T09:00', ends_at: '2026-12-09T12:00', registration_opens_at: '', registration_closes_at: '', open_now: 'true', close_at_start: 'true', delivery_mode: 'online', location: '', meeting_url: 'https://zoom.us/j/123456789', price_sar: '0', capacity: '20', attendance_percent: '80', completion_requirements: '' };
  const result = validateTrainingInput(values, { entity: 'offering', creating: true }, now);
  assert.match(result.errors.starts_at ?? '', /هذا الوقت مضى \(اليوم 9:00 ص، قبل 5 ساعات\)\. التسجيل يُغلق عند بداية الدفعة/);
  const future = validateTrainingInput({ ...values, starts_at: '2026-12-10T09:00', ends_at: '2026-12-10T12:00' }, { entity: 'offering', creating: true }, now);
  assert.deepEqual(future.errors, {});
  assert.equal(future.warnings.starts_at, undefined);
  // The checkbox off: the closing date field is checked by itself.
  const custom = validateTrainingInput({ ...values, starts_at: '2026-12-10T09:00', ends_at: '2026-12-10T12:00', close_at_start: 'false', registration_closes_at: '2026-12-09T09:00' }, { entity: 'offering', creating: true }, now);
  assert.match(custom.errors.registration_closes_at ?? '', /مضى/);
});

test('database: completion requirements are optional and the terms snapshot carries the generated text; a past closing is refused', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated 10a-2 administrator']);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(1), 'training_admin', 'Isolated 10a-2 test']);
    const save = async (entity: string, payload: Record<string, unknown>, version = 0) =>
      (await db.query<{ r: { id: string; version: number; terms_version_id?: string } }>('select public.training_save($1,$2,$3,$4) as r', [entity, JSON.stringify(payload), version, 'اختبار الحزمة 10أ-2'])).rows[0].r;
    const category = await save('category', { name: 'عام', slug: 'general', description: '', active: true });
    const course = await save('course', { title: 'دورة اختيارية الشروط', slug: 'optional-terms', summary: 'دورة معزولة لاختبار شروط الإكمال الاختيارية', outcomes: ['مخرج'], audience: 'الجميع', prerequisites: '', category_id: category.id });
    await db.query('select public.training_transition($1,$2,$3,$4,$5)', ['course', course.id, course.version, 'published', 'نشر دورة الاختبار']);
    const trainer = await makeTrainer(db, 2, { display_name: 'مدرب', specialty: 'عام' });
    const offering = await save('offering', { course_id: course.id, starts_at: '2060-10-01T06:00:00Z', ends_at: '2060-10-01T09:00:00Z', registration_opens_at: '2060-09-01T06:00:00Z', registration_closes_at: '2060-10-01T06:00:00Z', delivery_mode: 'online', location: '', price_halalas: 0, capacity: 20, attendance_threshold_bps: 8000, completion_requirements: '' });
    await save('session', { offering_id: offering.id, title: 'جلسة', starts_at: '2060-10-01T06:00:00Z', ends_at: '2060-10-01T09:00:00Z', active: true });
    const workspace = (await db.query<{ r: { offerings: Array<{ id: string; version: number }> } }>('select public.training_workspace() as r')).rows[0].r;
    const current = workspace.offerings.find(item => item.id === offering.id)!;
    const assigned = (await db.query<{ r: { version: number } }>('select public.training_assign_trainer($1,$2,true,$3,$4) as r', [offering.id, trainer.id, current.version, 'إسناد'])).rows[0].r;
    // Publishing works with no completion requirements at all.
    await db.query('select public.training_transition($1,$2,$3,$4,$5)', ['offering', offering.id, assigned.version, 'published', 'نشر بلا شروط إكمال مكتوبة']);
    await db.exec('reset role;');
    const snapshot = (await db.query<{ text: string }>(`select t.terms->>'completion_requirements' as text from public.offerings o join private.offering_terms_versions t on t.id=o.terms_version_id where o.id=$1`, [offering.id])).rows[0].text;
    assert.equal(snapshot, 'حضور 80% من مدة الجلسات على الأقل');
    assert.equal((await db.query<{ t: string }>(`select private.completion_terms_text(7550) as t`)).rows[0].t, 'حضور 75.5% من مدة الجلسات على الأقل');
    // A closing time in the past is refused for a new offering and for a changed closing time.
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(save('offering', { course_id: course.id, starts_at: '2020-01-02T06:00:00Z', ends_at: '2020-01-02T09:00:00Z', registration_opens_at: '2020-01-01T06:00:00Z', registration_closes_at: '2020-01-02T06:00:00Z', delivery_mode: 'online', location: '', price_halalas: 0, capacity: 20, attendance_threshold_bps: 8000, completion_requirements: '' }), /Registration close must be in the future/);
  } finally { await db.close(); }
});
