import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, userId } from './helpers/database';

type Row = { id: string; version: number; [key: string]: unknown };
const reason = 'Approved isolated trainer access guard fixture';

async function rpc<T = Row>(db: PGlite, sql: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${sql} as value`, args)).rows[0].value;
}

const save = (db: PGlite, entity: string, payload: object, expectedVersion = 0) =>
  rpc(db, 'training_save($1,$2,$3,$4)', [entity, JSON.stringify(payload), expectedVersion, reason]);

const transition = (db: PGlite, entity: string, row: Row, status: string) =>
  rpc(db, 'training_transition($1,$2,$3,$4,$5)', [entity, row.id, row.version, status, reason]);

async function currentOffering(db: PGlite, id: string) {
  const workspace = await rpc<{ offerings: Row[] }>(db, 'training_workspace()');
  return workspace.offerings.find((offering) => offering.id === id)!;
}

async function assign(db: PGlite, offering: Row, trainer: Row, enabled: boolean) {
  return rpc(db, 'training_assign_trainer($1,$2,$3,$4,$5)', [
    offering.id, trainer.id, enabled, offering.version, reason,
  ]);
}

async function fixture() {
  const db = await createDatabase();
  for (let n = 1; n <= 3; n++) await createUser(db, n, { mfa: true });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
  await asUser(db, 1, { aal: 'aal2' });
  await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', reason]);
  await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(3), 'trainer', reason]);
  await asUser(db, 2, { aal: 'aal2' });

  const category = await save(db, 'category', {
    name: 'Trainer guard', slug: 'trainer-guard', description: '', active: true,
  });
  let course = await save(db, 'course', {
    slug: 'trainer-guard-course', title: 'Trainer guard course',
    summary: 'An isolated fixture for trainer account integrity.', outcomes: ['Preserve delivery access'],
    audience: 'Staff', prerequisites: '', category_id: category.id,
  });
  const trainer = await save(db, 'trainer', {
    display_name: 'Assigned trainer', bio: '', specialty: '', user_id: userId(3), active: true,
  });
  course = await transition(db, 'course', course, 'published');
  let offering = await save(db, 'offering', {
    course_id: course.id,
    starts_at: '2099-01-10T09:00:00Z', ends_at: '2099-01-10T13:00:00Z',
    registration_opens_at: '2099-01-01T00:00:00Z', registration_closes_at: '2099-01-09T23:00:00Z',
    delivery_mode: 'online', location: '', price_halalas: 0, capacity: 20,
    attendance_threshold_bps: 8000, completion_requirements: 'Attend at least 80 percent.',
  });
  await save(db, 'session', {
    offering_id: offering.id, title: 'Guard session', starts_at: '2099-01-10T09:00:00Z',
    ends_at: '2099-01-10T11:00:00Z', active: true,
  });
  offering = await assign(db, await currentOffering(db, offering.id), trainer, true);
  offering = await transition(db, 'offering', offering, 'published');
  return { db, trainer, offering };
}

test('published trainer assignment blocks role revocation and account disable until unassigned', async () => {
  const { db, trainer, offering } = await fixture();
  try {
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(
      db.query('select public.admin_set_role($1,$2,false,$3)', [userId(3), 'trainer', reason]),
      (error: Error & { code?: string; hint?: string }) => {
        assert.match(error.message, /Unassign trainer from published offerings before revoking trainer role/);
        assert.equal(error.code, '23514');
        assert.equal(error.hint, 'RAZ_TRAINER_ROLE_ASSIGNED');
        return true;
      },
    );
    await assert.rejects(
      db.query('select public.admin_set_account_status($1,false,$2)', [userId(3), reason]),
      (error: Error & { code?: string; hint?: string }) => {
        assert.match(error.message, /Unassign trainer from published offerings before disabling account/);
        assert.equal(error.code, '23514');
        assert.equal(error.hint, 'RAZ_TRAINER_ACCOUNT_ASSIGNED');
        return true;
      },
    );

    await db.exec('reset role;');
    assert.equal((await db.query<{ status: string }>(
      'select status from private.access_subjects where user_id=$1', [userId(3)],
    )).rows[0].status, 'active');
    assert.equal((await db.query<{ revoked_at: unknown }>(
      "select revoked_at from private.staff_role_grants where user_id=$1 and role_name='trainer'", [userId(3)],
    )).rows[0].revoked_at, null);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::integer as count from private.audit_events where target_user_id=$1 and action in ('roles.revoke','accounts.disable')",
      [userId(3)],
    )).rows[0].count, 0);

    await asUser(db, 2, { aal: 'aal2' });
    const replacement = await save(db, 'trainer', {
      display_name: 'Replacement trainer', bio: '', specialty: '', user_id: null, active: true,
    });
    await assign(db, await currentOffering(db, offering.id), replacement, true);
    await assign(db, await currentOffering(db, offering.id), trainer, false);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,false,$3)', [userId(3), 'trainer', reason]);
    await db.query('select public.admin_set_account_status($1,false,$2)', [userId(3), reason]);

    await db.exec('reset role;');
    assert.equal((await db.query<{ status: string }>(
      'select status from private.access_subjects where user_id=$1', [userId(3)],
    )).rows[0].status, 'disabled');
    assert.ok((await db.query<{ revoked_at: unknown }>(
      "select revoked_at from private.staff_role_grants where user_id=$1 and role_name='trainer'", [userId(3)],
    )).rows[0].revoked_at);
    assert.equal((await db.query<{ count: number }>(
      "select count(*)::integer as count from private.audit_events where target_user_id=$1 and action in ('roles.revoke','accounts.disable')",
      [userId(3)],
    )).rows[0].count, 2);
  } finally {
    await db.close();
  }
});
