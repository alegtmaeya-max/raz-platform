import test from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';

type Row = { id: string; version: number; status?: string; [key: string]: unknown };
const reason = 'Isolated closed-registration access acceptance';

async function save(db: PGlite, entity: string, payload: Record<string, unknown>, version = 0) {
  return (await db.query<{ row: Row }>(
    'select public.training_save($1,$2,$3,$4) as row',
    [entity, JSON.stringify(payload), version, reason],
  )).rows[0].row;
}

async function transition(db: PGlite, entity: 'course' | 'offering', row: Row, status: string) {
  return (await db.query<{ row: Row }>(
    'select public.training_transition($1,$2,$3,$4,$5) as row',
    [entity, row.id, row.version, status, reason],
  )).rows[0].row;
}

test('closing registration hides the offering publicly but preserves enrolled learner and assigned trainer access', async () => {
  const db = await createDatabase();
  try {
    for (let index = 1; index <= 5; index++) await createUser(db, index, { mfa: index <= 3 });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', reason]);
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(3), 'trainer', reason]);

    await asUser(db, 2, { aal: 'aal2' });
    const category = await save(db, 'category', { name: 'Closed access fixture', slug: 'closed-access', description: '', active: true });
    const trainer = await save(db, 'trainer', { display_name: 'Assigned fixture trainer', bio: '', specialty: '', user_id: userId(3), active: true });
    let course = await save(db, 'course', {
      slug: 'closed-access-course', title: 'Closed access course', summary: 'Verifies the closed registration lifecycle.',
      outcomes: ['Verify preserved access'], audience: 'Acceptance testers', prerequisites: '', category_id: category.id,
    });
    course = await transition(db, 'course', course, 'published');
    let offering = await save(db, 'offering', {
      course_id: course.id,
      starts_at: '2099-10-10T09:00:00Z', ends_at: '2099-10-10T12:00:00Z',
      registration_opens_at: '2099-09-01T09:00:00Z', registration_closes_at: '2099-10-09T09:00:00Z',
      delivery_mode: 'online', location: '', price_halalas: 10000, capacity: 20,
      attendance_threshold_bps: 8000, completion_requirements: 'Attend the scheduled session.',
    });
    await save(db, 'session', {
      offering_id: offering.id, title: 'Closed access session',
      starts_at: '2099-10-10T09:00:00Z', ends_at: '2099-10-10T12:00:00Z', active: true,
    });
    const workspace = (await db.query<{ value: { offerings: Row[] } }>(
      'select public.training_workspace() as value',
    )).rows[0].value;
    offering = workspace.offerings.find((item) => item.id === offering.id)!;
    offering = (await db.query<{ row: Row }>(
      'select public.training_assign_trainer($1,$2,true,$3,$4) as row',
      [offering.id, trainer.id, offering.version, reason],
    )).rows[0].row;
    offering = await transition(db, 'offering', offering, 'published');

    await db.exec('reset role;');
    await db.query(
      "insert into public.enrollments(learner_id,offering_id,status) values($1,$2,'active')",
      [userId(4), offering.id],
    );
    await asUser(db, 2, { aal: 'aal2' });
    const closed = await transition(db, 'offering', offering, 'closed');
    assert.equal(closed.status, 'closed');

    await asAnon(db);
    const catalog = (await db.query<{ value: { offerings: Row[] } }>(
      'select public.training_catalog() as value',
    )).rows[0].value;
    assert.equal(catalog.offerings.some((item) => item.id === offering.id), false);

    for (const identity of [3, 4]) {
      await asUser(db, identity, { aal: identity === 3 ? 'aal2' : 'aal1' });
      const context = (await db.query<{ value: { offering: Row } }>(
        'select public.training_offering_context($1) as value', [offering.id],
      )).rows[0].value;
      assert.equal(context.offering.status, 'closed');
    }

    await asUser(db, 5);
    await assert.rejects(
      db.query('select public.training_offering_context($1)', [offering.id]),
      /Offering access denied/,
    );
  } finally {
    await db.close();
  }
});
