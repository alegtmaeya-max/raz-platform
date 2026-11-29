import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';

type Row = { id: string; version: number; status?: string; [key: string]: unknown };
type OfferingWorkspace = {
  courses: Row[];
  offerings: Row[];
  categories: Row[];
  trainers: Row[];
  sessions: Row[];
  assignments: Array<{ offering_id: string; trainer_id: string; active: boolean }>;
  trainer_accounts: Row[];
};

const reason = 'Approved isolated offering workspace fixture';

async function rpc<T = Row>(db: PGlite, sql: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${sql} as value`, args)).rows[0].value;
}

const save = (db: PGlite, entity: string, payload: object, expectedVersion = 0) =>
  rpc<Row>(db, 'training_save($1,$2,$3,$4)', [entity, JSON.stringify(payload), expectedVersion, reason]);

const transition = (db: PGlite, entity: string, row: Row, status: string) =>
  rpc<Row>(db, 'training_transition($1,$2,$3,$4,$5)', [entity, row.id, row.version, status, reason]);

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

test('offering workspace keeps the target editor complete while excluding unrelated records', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', reason]);
    await asUser(db, 2, { aal: 'aal2' });

    const targetCategory = await save(db, 'category', { name: 'Target category', slug: 'target-category', description: '', active: true });
    const unrelatedCategory = await save(db, 'category', { name: 'Unrelated category', slug: 'unrelated-category', description: '', active: true });
    const sharedTrainer = await save(db, 'trainer', { display_name: 'Shared trainer', bio: '', specialty: '', user_id: null, active: true });
    const unrelatedTrainer = await save(db, 'trainer', { display_name: 'Unrelated trainer', bio: '', specialty: '', user_id: null, active: true });

    const targetCourse = await transition(db, 'course', await save(db, 'course', {
      slug: 'target-offering-course', title: 'Target offering course', summary: 'Target summary',
      outcomes: ['Target outcome'], audience: 'Learners', prerequisites: '', category_id: targetCategory.id,
    }), 'published');
    const conflictCourse = await transition(db, 'course', await save(db, 'course', {
      slug: 'conflict-offering-course', title: 'Conflict offering course', summary: 'Conflict summary',
      outcomes: ['Conflict outcome'], audience: 'Learners', prerequisites: '', category_id: targetCategory.id,
    }), 'published');
    const unrelatedCourse = await transition(db, 'course', await save(db, 'course', {
      slug: 'unrelated-offering-course', title: 'Unrelated offering course', summary: 'Unrelated summary',
      outcomes: ['Unrelated outcome'], audience: 'Learners', prerequisites: '', category_id: unrelatedCategory.id,
    }), 'published');

    const targetOffering = await save(db, 'offering', offeringInput(targetCourse.id, '01'));
    const conflictOffering = await save(db, 'offering', offeringInput(conflictCourse.id, '02'));
    const unrelatedOffering = await save(db, 'offering', offeringInput(unrelatedCourse.id, '03'));
    const targetSession = await save(db, 'session', {
      offering_id: targetOffering.id, title: 'Target session',
      starts_at: '2099-01-10T09:00:00Z', ends_at: '2099-01-10T11:00:00Z', active: true,
    });
    const inactiveTargetSession = await save(db, 'session', {
      offering_id: targetOffering.id, title: 'Inactive target session',
      starts_at: '2099-01-10T11:00:00Z', ends_at: '2099-01-10T12:00:00Z', active: false,
    });
    const conflictSession = await save(db, 'session', {
      offering_id: conflictOffering.id, title: 'Conflict session',
      starts_at: '2099-02-10T09:00:00Z', ends_at: '2099-02-10T11:00:00Z', active: true,
    });
    const unrelatedSession = await save(db, 'session', {
      offering_id: unrelatedOffering.id, title: 'Unrelated session',
      starts_at: '2099-03-10T09:00:00Z', ends_at: '2099-03-10T11:00:00Z', active: true,
    });

    let full = await rpc<OfferingWorkspace>(db, 'training_workspace()');
    const current = (id: string) => full.offerings.find((row) => row.id === id)!;
    await rpc(db, 'training_assign_trainer($1,$2,true,$3,$4)', [targetOffering.id, sharedTrainer.id, current(targetOffering.id).version, reason]);
    full = await rpc<OfferingWorkspace>(db, 'training_workspace()');
    await rpc(db, 'training_assign_trainer($1,$2,true,$3,$4)', [conflictOffering.id, sharedTrainer.id, current(conflictOffering.id).version, reason]);
    full = await rpc<OfferingWorkspace>(db, 'training_workspace()');
    await rpc(db, 'training_assign_trainer($1,$2,true,$3,$4)', [unrelatedOffering.id, unrelatedTrainer.id, current(unrelatedOffering.id).version, reason]);
    full = await rpc<OfferingWorkspace>(db, 'training_workspace()');
    await transition(db, 'offering', current(conflictOffering.id), 'published');
    full = await rpc<OfferingWorkspace>(db, 'training_workspace()');
    await transition(db, 'offering', current(unrelatedOffering.id), 'published');

    const fullStart = performance.now();
    full = await rpc<OfferingWorkspace>(db, 'training_workspace()');
    const fullDurationMs = performance.now() - fullStart;
    const scopedStart = performance.now();
    const scoped = await rpc<OfferingWorkspace>(db, 'training_offering_workspace($1)', [targetOffering.id]);
    const scopedDurationMs = performance.now() - scopedStart;
    const fullBytes = Buffer.byteLength(JSON.stringify(full));
    const scopedBytes = Buffer.byteLength(JSON.stringify(scoped));
    console.log(JSON.stringify({
      metric: 'training_offering_workspace',
      full_bytes: fullBytes,
      scoped_bytes: scopedBytes,
      full_ms: Number(fullDurationMs.toFixed(3)),
      scoped_ms: Number(scopedDurationMs.toFixed(3)),
    }));

    assert.deepEqual(scoped.courses.map((row) => row.id), [targetCourse.id]);
    assert.deepEqual(scoped.categories.map((row) => row.id), [targetCategory.id]);
    assert.deepEqual(new Set(scoped.offerings.map((row) => row.id)), new Set([targetOffering.id, conflictOffering.id]));
    assert.deepEqual(new Set(scoped.sessions.map((row) => row.id)), new Set([targetSession.id, inactiveTargetSession.id, conflictSession.id]));
    assert.deepEqual(new Set(scoped.assignments.map((row) => row.offering_id)), new Set([targetOffering.id, conflictOffering.id]));
    assert.equal(scoped.trainers.some((row) => row.id === unrelatedTrainer.id), true, 'active trainer choices stay available');
    assert.equal(scoped.offerings.some((row) => row.id === unrelatedOffering.id), false);
    assert.equal(scoped.sessions.some((row) => row.id === unrelatedSession.id), false);
    assert.ok(scopedBytes < fullBytes, `expected ${scopedBytes} scoped bytes to be below ${fullBytes} full bytes`);

    const missing = await rpc<OfferingWorkspace>(db, 'training_offering_workspace($1)', ['00000000-0000-4000-8000-000000000099']);
    for (const value of Object.values(missing)) assert.deepEqual(value, []);

    await asUser(db, 1, { aal: 'aal2' });
    assert.ok(await rpc(db, 'training_offering_workspace($1)', [targetOffering.id])); // 2026-11-29: a system administrator now passes every role check.
    await asAnon(db);
    await assert.rejects(rpc(db, 'training_offering_workspace($1)', [targetOffering.id]), /permission denied/);
  } finally {
    await db.close();
  }
});
