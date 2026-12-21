import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, makeTrainer, userId } from './helpers/database';

type Row = { id: string; version: number; [key: string]: unknown };
type Workspace = { courses: Row[]; offerings: Row[]; categories: Row[]; trainers: Row[]; sessions: Row[]; assignments: { offering_id: string; trainer_id: string; active: boolean }[]; trainer_accounts: Row[] };
const reason = 'Approved isolated training fixture';
async function rpc<T = Row>(db: PGlite, sql: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${sql} as value`, args)).rows[0].value;
}
const save = (db: PGlite, entity: string, payload: object, expectedVersion = 0) =>
  rpc(db, 'training_save($1,$2,$3,$4)', [entity, JSON.stringify(payload), expectedVersion, reason]);
const workspace = (db: PGlite) => rpc<Workspace>(db, 'training_workspace()');
const transition = (db: PGlite, entity: string, row: Row, status: string) =>
  rpc(db, 'training_transition($1,$2,$3,$4,$5)', [entity, row.id, row.version, status, reason]);
async function current(db: PGlite, id: string) { return (await workspace(db)).offerings.find((x) => x.id === id)!; }
async function assign(db: PGlite, offering: Row, trainer: Row, enabled = true) {
  return rpc(db, 'training_assign_trainer($1,$2,$3,$4,$5)', [offering.id, trainer.id, enabled, offering.version, reason]);
}
function fields(row: Row, names: string[]) { return Object.fromEntries(['id', ...names].map((name) => [name, row[name]])); }
const offeringFields = ['course_id', 'starts_at', 'ends_at', 'registration_opens_at', 'registration_closes_at', 'delivery_mode', 'location', 'price_halalas', 'capacity', 'attendance_threshold_bps', 'completion_requirements'];
const courseFields = ['slug', 'title', 'summary', 'outcomes', 'audience', 'prerequisites', 'category_id'];
const sessionFields = ['offering_id', 'title', 'starts_at', 'ends_at', 'active'];
// Far-future fixed instants keep admission-window tests deterministic without changing clock behavior.
const offeringInput = (courseId: string, month = '01') => ({
  course_id: courseId, starts_at: `2099-${month}-10T09:00:00Z`, ends_at: `2099-${month}-10T13:00:00Z`,
  registration_opens_at: `2099-${month}-01T00:00:00Z`, registration_closes_at: `2099-${month}-09T23:00:00Z`,
  delivery_mode: 'online', location: '', price_halalas: 12500, capacity: 20, attendance_threshold_bps: 8000,
  completion_requirements: 'Attend at least 80 percent of the scheduled training.',
});
async function fixture() {
  const db = await createDatabase();
  for (let n = 1; n <= 8; n++) await createUser(db, n, { mfa: n <= 6 });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
  await asUser(db, 1, { aal: 'aal2' });
  for (const [n, role] of [[2, 'training_admin'], [3, 'trainer'], [4, 'support'], [5, 'finance'], [6, 'trainer']] as const) {
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(n), role, reason]);
  }
  await asUser(db, 2, { aal: 'aal2' });
  return db;
}
async function basic(db: PGlite, suffix = '') {
  const category = await save(db, 'category', { name: 'Professional skills', slug: `professional${suffix}`, description: '', active: true });
  const trainer = await makeTrainer(db, 3, { display_name: 'Fixture trainer', bio: 'Public biography', specialty: 'Facilitation' });
  const course = await save(db, 'course', { slug: `training-fixture${suffix}`, title: 'Training fixture', summary: 'A complete isolated training fixture.',
    outcomes: ['Demonstrate the skill'], audience: 'Professionals', prerequisites: '', category_id: category.id });
  return { category, trainer, course };
}
async function publishable(db: PGlite) {
  const data = await basic(db);
  data.course = await transition(db, 'course', data.course, 'published');
  let offering = await save(db, 'offering', offeringInput(data.course.id));
  const session = await save(db, 'session', { offering_id: offering.id, title: 'Morning session', starts_at: '2099-01-10T09:00:00Z', ends_at: '2099-01-10T11:00:00Z', active: true });
  offering = await assign(db, await current(db, offering.id), data.trainer);
  return { ...data, offering, session };
}

test('M2 denies non-training roles, forged metadata, stale/revoked sessions and all direct private access', async () => {
  const db = await fixture();
  try {
    for (const n of [3, 4, 5, 7]) {
      await asUser(db, n, { aal: 'aal2', metadata: { role: 'training_admin' } });
      await assert.rejects(workspace(db), /Training administration access denied/);
      await assert.rejects(save(db, 'category', { name: 'Blocked', slug: 'blocked' }), /Training administration access denied/);
    }
    // Password-only (aal1) training admin reads the workspace since 2026-11-15.
    await asUser(db, 2);
    await workspace(db);
    await asUser(db, 2, { aal: 'aal2' });
    for (const table of ['training_categories', 'training_trainers', 'training_sessions', 'training_assignments', 'offering_terms_versions']) {
      await assert.rejects(db.query(`select * from private.${table}`), /permission denied/);
    }
    for (const call of ["training_terms_snapshot('00000000-0000-4000-8000-000000000001')", 'lock_training_mutation()', "training_offering_row('00000000-0000-4000-8000-000000000001')"]) {
      await assert.rejects(db.query(`select private.${call}`), /permission denied/);
    }
    await db.exec('begin isolation level repeatable read;');
    await assert.rejects(save(db, 'category', { name: 'Blocked', slug: 'blocked' }), /read committed/);
    await db.exec('rollback;');
    await db.query('select public.revoke_current_session()');
    await assert.rejects(workspace(db), /Training administration access denied/);
    await asAnon(db);
    await assert.rejects(workspace(db), /permission denied/);
    await assert.rejects(db.query('select private.access_context()'), /permission denied/);
    assert.deepEqual((await rpc<{ courses: unknown[] }>(db, 'training_catalog_page()')).courses, []);
  } finally { await db.close(); }
});

test('M2 drafts stay private, publication validates completeness and catalog never exposes trainer account identity', async () => {
  const db = await fixture();
  try {
    const { category, trainer, course } = await basic(db);
    await asAnon(db);
    assert.equal((await db.query('select * from public.courses')).rows.length, 0);
    assert.deepEqual((await rpc<{ courses: unknown[] }>(db, 'training_catalog_page()')).courses, [], 'drafts never reach the public catalog');
    await asUser(db, 2, { aal: 'aal2' });
    const incomplete = await save(db, 'course', { slug: 'incomplete', title: 'Incomplete course', summary: 'Draft without publication prerequisites', outcomes: [], audience: '', prerequisites: '', category_id: null });
    await assert.rejects(transition(db, 'course', incomplete, 'published'), /requires active category/);
    const publishedCourse = await transition(db, 'course', course, 'published');
    let offering = await save(db, 'offering', offeringInput(course.id));
    await assert.rejects(transition(db, 'offering', offering, 'published'), /assigned trainer/);
    offering = await assign(db, offering, trainer);
    await assert.rejects(transition(db, 'offering', offering, 'published'), /active session/);
    await save(db, 'session', { offering_id: offering.id, title: 'Morning session', starts_at: '2099-01-10T09:00:00Z', ends_at: '2099-01-10T11:00:00Z' });
    offering = await transition(db, 'offering', await current(db, offering.id), 'published');
    await assert.rejects(save(db, 'category', { id: category.id, name: category.name, slug: category.slug, description: '', active: false }, category.version), /Archive published courses/);
    await asAnon(db);
    // Package 13: the bounded RPCs are the only public catalog (the legacy training_catalog() is gone).
    assert.equal((await rpc<{ courses: Row[] }>(db, 'training_catalog_page()')).courses.length, 1);
    const catalog = await rpc<{ course: Row; offerings: Row[]; trainers: Row[]; sessions: Row[] }>(db,
      'training_public_course($1,null,null,$2)', [course.slug, offering.id]);
    assert.equal(catalog.offerings.length, 1);
    assert.equal(catalog.sessions.length, 1);
    assert.equal(catalog.trainers.length, 1);
    assert.equal(catalog.trainers[0].user_id, undefined);
    assert.equal(catalog.offerings[0].occupied_seats, undefined);
    assert.equal(JSON.stringify(catalog).includes('example.test'), false);
    assert.equal(JSON.stringify(catalog).includes(userId(3)), false);
    await asUser(db, 2, { aal: 'aal2' });
    await transition(db, 'offering', offering, 'archived');
    await transition(db, 'course', publishedCourse, 'archived');
    await asAnon(db);
    assert.deepEqual((await rpc<{ courses: unknown[] }>(db, 'training_catalog_page()')).courses, []);
    assert.equal((await rpc<{ course: unknown }>(db, 'training_public_course($1)', [course.slug])).course, null);
    assert.equal((await db.query('select * from public.offerings')).rows.length, 0);
  } finally { await db.close(); }
});

test('M2 rejects stale versions, invalid dates/prices/capacity and unknown fields without partial audit or writes', async () => {
  const db = await fixture();
  try {
    const { course } = await basic(db);
    const offering = await save(db, 'offering', offeringInput(course.id));
    await assert.rejects(save(db, 'offering', { ...fields(offering, offeringFields), capacity: 21 }, 999), /changed; reload/);
    for (const patch of [{ capacity: 0 }, { capacity: 1.5 }, { price_halalas: -1 }, { price_halalas: 5.5 },
      { ends_at: '2099-01-10T08:00:00Z' }, { starts_at: 'infinity' }, { registration_closes_at: '2099-01-10T10:00:00Z' },
      { registration_opens_at: '2099-01-10T00:00:00Z' }, { attendance_threshold_bps: 10001 }, { status: 'published' }, { owner_id: userId(1) }]) {
      await assert.rejects(save(db, 'offering', { ...fields(offering, offeringFields), ...patch }, offering.version));
    }
    await assert.rejects(save(db, 'course', { ...fields(course, courseFields), id: undefined }), /duplicate key/);
    const before = await current(db, offering.id);
    assert.equal(before.version, 1);
    assert.equal(before.capacity, 20);
    const updated = await save(db, 'offering', { ...fields(offering, offeringFields), capacity: 21 }, offering.version);
    assert.equal(updated.version, 2);
    await assert.rejects(save(db, 'offering', { ...fields(offering, offeringFields), capacity: 22 }, offering.version), /changed; reload/);
    await db.exec('reset role;');
    const audits = await db.query<{ count: number }>("select count(*)::integer as count from private.audit_events where action='training.offering.update'");
    assert.equal(audits.rows[0].count, 1);
  } finally { await db.close(); }
});

test('M2 schedules enforce containment, no overlap and trainer conflicts; assignments grant and revoke only offering scope', async () => {
  const db = await fixture();
  try {
    const data = await publishable(db);
    const published = await transition(db, 'offering', data.offering, 'published');
    await assert.rejects(save(db, 'session', { offering_id: published.id, title: 'Outside offering', starts_at: '2099-01-10T08:00:00Z', ends_at: '2099-01-10T09:00:00Z' }), /within offering/);
    await assert.rejects(save(db, 'session', { offering_id: published.id, title: 'Overlapping session', starts_at: '2099-01-10T10:00:00Z', ends_at: '2099-01-10T12:00:00Z' }), /sessions overlap/);
    await assert.rejects(save(db, 'session', { ...fields(data.session, sessionFields), active: false }, data.session.version), /requires an active session/);
    let other = await save(db, 'offering', offeringInput(data.course.id));
    await save(db, 'session', { offering_id: other.id, title: 'Conflicting session', starts_at: '2099-01-10T10:00:00Z', ends_at: '2099-01-10T12:00:00Z' });
    other = await current(db, other.id);
    await assert.rejects(assign(db, other, data.trainer), /overlapping assigned session/);
    await asUser(db, 3, { aal: 'aal2' });
    const scoped = await rpc<{ course: Row; enrollment: unknown }>(db, 'training_offering_context($1)', [published.id]);
    assert.equal(scoped.course.id, data.course.id);
    assert.equal(scoped.enrollment, null);
    assert.equal((await rpc<Row[]>(db, 'training_my_offerings()')).length, 1);
    await assert.rejects(rpc(db, 'training_offering_context($1)', [other.id]), /access denied/);
    await asUser(db, 6, { aal: 'aal2' });
    assert.deepEqual(await rpc<Row[]>(db, 'training_my_offerings()'), []);
    await asUser(db, 2, { aal: 'aal2' });
    const external = await makeTrainer(db, 10, { display_name: 'External trainer' });
    let latest = await assign(db, await current(db, published.id), external);
    latest = await assign(db, latest, data.trainer, false);
    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'training_offering_context($1)', [published.id]), /access denied/);
    assert.deepEqual(await rpc<Row[]>(db, 'training_my_offerings()'), []);
  } finally { await db.close(); }
});

test('M2 trainer account reassignment revokes the old offering scope and grants only the new account', async () => {
  const db = await fixture();
  try {
    const data = await basic(db);
    let offering = await save(db, 'offering', offeringInput(data.course.id));
    await save(db, 'session', { offering_id: offering.id, title: 'Reassignment session', starts_at: '2099-01-10T09:00:00Z', ends_at: '2099-01-10T11:00:00Z', active: true });
    offering = await assign(db, await current(db, offering.id), data.trainer);

    await asUser(db, 3, { aal: 'aal2' });
    assert.equal((await rpc<{ offering: Row }>(db, 'training_offering_context($1)', [offering.id])).offering.id, offering.id);
    assert.equal((await rpc<Row[]>(db, 'training_my_offerings()')).length, 1);

    // Relinking a profile to another account is a legacy path: the target account must not already own a profile.
    await db.exec('reset role;');
    await db.query('delete from private.training_trainers where user_id=$1', [userId(6)]);
    await asUser(db, 2, { aal: 'aal2' });
    const moved = await save(db, 'trainer', {
      id: data.trainer.id,
      display_name: 'Fixture trainer',
      bio: 'Public biography',
      specialty: 'Facilitation',
      user_id: userId(6),
      active: true,
    }, data.trainer.version);
    assert.equal(moved.version, data.trainer.version + 1);

    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'training_offering_context($1)', [offering.id]), /access denied/);
    assert.deepEqual(await rpc<Row[]>(db, 'training_my_offerings()'), []);

    await asUser(db, 6, { aal: 'aal2' });
    assert.equal((await rpc<{ offering: Row }>(db, 'training_offering_context($1)', [offering.id])).offering.id, offering.id);
    assert.equal((await rpc<Row[]>(db, 'training_my_offerings()')).length, 1);

    await db.exec('reset role;');
    assert.deepEqual((await db.query(
      'select trainer_id, revoked_at is null as active from private.offering_trainers where offering_id=$1 order by trainer_id',
      [offering.id],
    )).rows, [
      { trainer_id: userId(3), active: false },
      { trainer_id: userId(6), active: true },
    ]);
  } finally { await db.close(); }
});

test('M2 keeps archived courses immutable until an explicit draft restoration', async () => {
  const db = await fixture();
  try {
    const data = await basic(db);
    const archived = await transition(db, 'course', data.course, 'archived');
    await assert.rejects(
      save(db, 'course', { ...fields(archived, courseFields), title: 'Forbidden archived edit' }, archived.version),
      /Archived course must be restored before editing/,
    );
    const restored = await transition(db, 'course', archived, 'draft');
    const edited = await save(db, 'course', { ...fields(restored, courseFields), title: 'Restored editable course' }, restored.version);
    assert.equal(edited.title, 'Restored editable course');
  } finally { await db.close(); }
});

test('M2 keeps archived offerings immutable until an explicit draft restoration', async () => {
  const db = await fixture();
  try {
    const data = await publishable(db);
    const archived = await transition(db, 'offering', data.offering, 'archived');
    await assert.rejects(
      save(db, 'offering', { ...fields(archived, offeringFields), capacity: Number(archived.capacity) + 1 }, archived.version),
      /Archived offering must be restored before editing/,
    );
    const restored = await transition(db, 'offering', archived, 'draft');
    const edited = await save(db, 'offering', { ...fields(restored, offeringFields), capacity: Number(restored.capacity) + 1 }, restored.version);
    assert.equal(edited.capacity, Number(restored.capacity) + 1);
  } finally { await db.close(); }
});


test('M2 keeps archived offering sessions and trainer assignments immutable until restoration', async () => {
  const db = await fixture();
  try {
    const data = await publishable(db);
    const archived = await transition(db, 'offering', data.offering, 'archived');
    await assert.rejects(
      save(db, 'session', { ...fields(data.session, sessionFields), title: 'Forbidden archived session edit' }, data.session.version),
      /Editable offering required/,
    );
    await assert.rejects(
      assign(db, archived, data.trainer, false),
      /Editable offering and active trainer required/,
    );

    const restored = await transition(db, 'offering', archived, 'draft');
    const editedSession = await save(
      db,
      'session',
      { ...fields(data.session, sessionFields), title: 'Restored editable session' },
      data.session.version,
    );
    assert.equal(editedSession.title, 'Restored editable session');

    const reassigned = await assign(db, await current(db, restored.id), data.trainer, false);
    assert.ok(reassigned.version > restored.version);
    const assignment = (await workspace(db)).assignments.find(
      (item) => item.offering_id === restored.id && item.trainer_id === data.trainer.id,
    );
    assert.equal(assignment?.active, false);
  } finally { await db.close(); }
});

test('M2 occupied seats protect capacity and terms; archived enrollment retains its immutable accepted history only for owner', async () => {
  const db = await fixture();
  try {
    const data = await publishable(db);
    let offering = await transition(db, 'offering', data.offering, 'published');
    const initialTerms = offering.terms_version_id;
    await db.exec('reset role;');
    for (const [n, status] of [[7, 'active'], [8, 'pending']] as const) {
      await db.query('insert into public.enrollments(learner_id,offering_id,status) values($1,$2,$3)', [userId(n), offering.id, status]);
    }
    await asUser(db, 2, { aal: 'aal2' });
    data.course = await save(db, 'course', { ...fields(data.course, courseFields), title: 'Renamed training fixture' }, data.course.version);
    offering = await current(db, offering.id);
    assert.notEqual(offering.terms_version_id, initialTerms);
    await db.exec('reset role;');
    await createUser(db, 9);
    await db.query('insert into public.enrollments(learner_id,offering_id,status) values($1,$2,$3)', [userId(9), offering.id, 'active']);
    const renamedTerms = offering.terms_version_id;
    await asUser(db, 2, { aal: 'aal2' });
    offering = await current(db, offering.id);
    assert.equal(offering.occupied_seats, 3);
    await assert.rejects(save(db, 'offering', { ...fields(offering, offeringFields), capacity: 1 }, offering.version), /below occupied/);
    for (const patch of [{ price_halalas: 0 }, { completion_requirements: 'Changed requirements' }, { starts_at: '2099-01-10T08:00:00Z' }]) {
      await assert.rejects(save(db, 'offering', { ...fields(offering, offeringFields), ...patch }, offering.version), /Occupied offering terms/);
    }
    await assert.rejects(save(db, 'session', { ...fields(data.session, sessionFields), starts_at: '2099-01-10T09:30:00Z' }, data.session.version), /Occupied offering schedule/);
    offering = await save(db, 'offering', { ...fields(offering, offeringFields), capacity: 22 }, offering.version);
    assert.notEqual(offering.terms_version_id, renamedTerms);
    offering = await transition(db, 'offering', offering, 'archived');
    await transition(db, 'course', data.course, 'archived');
    await assert.rejects(transition(db, 'offering', offering, 'draft'), /Occupied archived offering/);
    await asUser(db, 7);
    const own = await rpc<{ enrollment: Row; terms: { price_halalas: number }; sessions: Row[] }>(db, 'training_offering_context($1)', [offering.id]);
    assert.equal(own.enrollment.learner_id, userId(7));
    assert.equal(own.enrollment.accepted_terms_version_id, initialTerms);
    assert.equal(own.terms.price_halalas, 12500);
    assert.equal(own.sessions.length, 1);
    const history = await rpc<Array<Row & { course_title: string }>>(db, 'training_my_enrollments()');
    assert.equal(history.length, 1);
    assert.equal(history[0].course_title, 'Training fixture');
    await asUser(db, 8);
    const pendingHistory = await rpc<Array<Row & { course_title: string }>>(db, 'training_my_enrollments()');
    assert.equal(pendingHistory[0].status, 'pending');
    assert.equal(pendingHistory[0].course_title, 'Training fixture');
    await assert.rejects(rpc(db, 'training_offering_context($1)', [offering.id]), /access denied/);
    await asUser(db, 9);
    const renamedHistory = await rpc<Array<Row & { course_title: string }>>(db, 'training_my_enrollments()');
    assert.equal(renamedHistory[0].status, 'active');
    assert.equal(renamedHistory[0].course_title, 'Renamed training fixture');
    const renamedDetails = await rpc<{ terms: { course_title: string } }>(db, 'training_offering_context($1)', [offering.id]);
    assert.equal(renamedDetails.terms.course_title, 'Renamed training fixture');
    await asAnon(db);
    assert.equal((await rpc<{ courses: Row[] }>(db, 'training_catalog_page()')).courses.some(c => (c.next_offering as Row | null)?.id === offering.id), false);
    await db.exec('reset role;');
    await assert.rejects(db.query("update private.offering_terms_versions set terms='{}'"), /append-only/);
    await assert.rejects(db.query('update public.enrollments set accepted_terms_version_id=$1 where learner_id=$2', [offering.terms_version_id, userId(7)]), /immutable/);
  } finally { await db.close(); }
});

test('M2 migration backfills pre-existing enrollments to their original immutable offering terms', async () => {
  const legacyOffering = '20000000-0000-4000-8000-000000000001';
  let seeded = false;
  const db = await createDatabase({ beforeMigration: async (database, filename) => {
    if (!filename.endsWith('_m2_training_management.sql')) return;
    seeded = true;
    await createUser(database, 7);
    await database.exec(`
      insert into public.courses(id,slug,title,summary,status) values
        ('10000000-0000-4000-8000-000000000001','legacy-course','Legacy course','A pre-existing accepted training course.','archived');
      insert into public.offerings(id,course_id,starts_at,ends_at,delivery_mode,price_halalas,capacity,attendance_threshold_bps,status) values
        ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','2025-01-10T09:00:00Z','2025-01-10T13:00:00Z','online',43210,12,7500,'archived');
      insert into public.enrollments(learner_id,offering_id,status) values
        ('00000000-0000-4000-8000-000000000007','20000000-0000-4000-8000-000000000001','completed');
    `);
  } });
  try {
    assert.equal(seeded, true);
    const accepted = (await db.query<{ accepted_terms_version_id: string; terms_version_id: string }>(
      'select e.accepted_terms_version_id,o.terms_version_id from public.enrollments e join public.offerings o on o.id=e.offering_id',
    )).rows[0];
    assert.ok(accepted.accepted_terms_version_id);
    assert.equal(accepted.accepted_terms_version_id, accepted.terms_version_id);
    await asUser(db, 7);
    const details = await rpc<{ offering: Row; enrollment: Row; terms: Record<string, unknown> }>(db, 'training_offering_context($1)', [legacyOffering]);
    assert.equal(details.enrollment.status, 'completed');
    assert.equal(details.terms.price_halalas, 43210);
    assert.equal(details.terms.attendance_threshold_bps, 7500);
    assert.equal(details.terms.course_title, 'Legacy course');
    assert.equal(new Date(String(details.terms.starts_at)).toISOString(), '2025-01-10T09:00:00.000Z');
    assert.equal(new Date(String(details.offering.registration_closes_at)).toISOString(), '2025-01-10T09:00:00.000Z');
    await asAnon(db);
    assert.deepEqual((await rpc<{ courses: Row[] }>(db, 'training_catalog_page()')).courses, []);
  } finally { await db.close(); }
});

test('M2 course rename refreshes archived offering terms before a later restore and enrollment', async () => {
  const db = await fixture();
  try {
    const data = await publishable(db);
    let offering = await transition(db, 'offering', data.offering, 'published');
    const initialTerms = offering.terms_version_id;
    offering = await transition(db, 'offering', offering, 'archived');
    let course = await transition(db, 'course', data.course, 'archived');
    course = await transition(db, 'course', course, 'draft');
    course = await save(db, 'course', { ...fields(course, courseFields), title: 'Restored training fixture' }, course.version);
    offering = await current(db, offering.id);
    assert.notEqual(offering.terms_version_id, initialTerms);
    course = await transition(db, 'course', course, 'published');
    offering = await transition(db, 'offering', offering, 'draft');
    offering = await transition(db, 'offering', offering, 'published');
    await db.exec('reset role;');
    await createUser(db, 9);
    await db.query('insert into public.enrollments(learner_id,offering_id,status) values($1,$2,$3)', [userId(9), offering.id, 'active']);
    await asUser(db, 9);
    const history = await rpc<Array<Row & { course_title: string }>>(db, 'training_my_enrollments()');
    assert.equal(history[0].course_title, 'Restored training fixture');
    const details = await rpc<{ terms: { course_title: string } }>(db, 'training_offering_context($1)', [offering.id]);
    assert.equal(details.terms.course_title, 'Restored training fixture');
  } finally { await db.close(); }
});
