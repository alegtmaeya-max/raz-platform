import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';

type Row = { id: string; version: number; [key: string]: unknown };
type CourseWorkspace = {
  course: Row | null;
  offerings: Row[];
  categories: Row[];
  sessions: Row[];
  assignments: Array<{ offering_id: string; trainer_id: string; active: boolean }>;
};

const reason = 'Approved isolated course workspace fixture';

async function rpc<T = Row>(db: PGlite, sql: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${sql} as value`, args)).rows[0].value;
}

const save = (db: PGlite, entity: string, payload: object, expectedVersion = 0) =>
  rpc<Row>(db, 'training_save($1,$2,$3,$4)', [entity, JSON.stringify(payload), expectedVersion, reason]);

const offeringInput = (courseId: string, month: string) => ({
  course_id: courseId,
  starts_at: `2099-${month}-10T09:00:00Z`,
  ends_at: `2099-${month}-10T13:00:00Z`,
  registration_opens_at: `2099-${month}-01T00:00:00Z`,
  registration_closes_at: `2099-${month}-09T23:00:00Z`,
  delivery_mode: 'online',
  location: '',
  price_halalas: 12500,
  capacity: 20,
  attendance_threshold_bps: 8000,
  completion_requirements: 'Attend the scheduled training.',
});

test('course workspace scopes detail reads and keeps unrelated training records out', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', reason]);
    await asUser(db, 2, { aal: 'aal2' });

    const category = await save(db, 'category', { name: 'Scoped category', slug: 'scoped-category', description: '', active: true });
    const trainer = await save(db, 'trainer', { display_name: 'Scoped trainer', bio: '', specialty: '', user_id: null, active: true });
    const first = await save(db, 'course', { slug: 'first-scoped-course', title: 'First scoped course', summary: 'First course summary', outcomes: ['One'], audience: 'Learners', prerequisites: '', category_id: category.id });
    const second = await save(db, 'course', { slug: 'second-scoped-course', title: 'Second scoped course', summary: 'Second course summary', outcomes: ['Two'], audience: 'Learners', prerequisites: '', category_id: category.id });
    const firstOffering = await save(db, 'offering', offeringInput(first.id, '01'));
    const secondOffering = await save(db, 'offering', offeringInput(second.id, '02'));
    const firstSession = await save(db, 'session', { offering_id: firstOffering.id, title: 'First session', starts_at: '2099-01-10T09:00:00Z', ends_at: '2099-01-10T11:00:00Z', active: true });
    const secondSession = await save(db, 'session', { offering_id: secondOffering.id, title: 'Second session', starts_at: '2099-02-10T09:00:00Z', ends_at: '2099-02-10T11:00:00Z', active: true });
    const currentOfferings = await rpc<{ offerings: Row[] }>(db, 'training_workspace()');
    const currentFirst = currentOfferings.offerings.find((row) => row.id === firstOffering.id)!;
    const currentSecond = currentOfferings.offerings.find((row) => row.id === secondOffering.id)!;
    await rpc(db, 'training_assign_trainer($1,$2,true,$3,$4)', [firstOffering.id, trainer.id, currentFirst.version, reason]);
    await rpc(db, 'training_assign_trainer($1,$2,true,$3,$4)', [secondOffering.id, trainer.id, currentSecond.version, reason]);

    const scoped = await rpc<CourseWorkspace>(db, 'training_course_workspace($1)', [first.id]);
    assert.equal(scoped.course?.id, first.id);
    assert.deepEqual(scoped.offerings.map((row) => row.id), [firstOffering.id]);
    assert.deepEqual(scoped.sessions.map((row) => row.id), [firstSession.id]);
    assert.deepEqual(scoped.assignments.map((row) => row.offering_id), [firstOffering.id]);
    assert.equal(scoped.categories.some((row) => row.id === category.id), true);
    assert.equal(JSON.stringify(scoped).includes(second.title as string), false);
    assert.equal(JSON.stringify(scoped).includes(secondOffering.id), false);
    assert.equal(JSON.stringify(scoped).includes(secondSession.id), false);

    const missing = await rpc<CourseWorkspace>(db, 'training_course_workspace($1)', ['00000000-0000-4000-8000-000000000099']);
    assert.equal(missing.course, null);
    assert.deepEqual(missing.offerings, []);
    assert.deepEqual(missing.sessions, []);
    assert.deepEqual(missing.assignments, []);

    await asUser(db, 1, { aal: 'aal2' });
    assert.ok(await rpc(db, 'training_course_workspace($1)', [first.id])); // 2026-11-29: a system administrator now passes every role check.
    await asAnon(db);
    await assert.rejects(rpc(db, 'training_course_workspace($1)', [first.id]), /permission denied/);
  } finally {
    await db.close();
  }
});
