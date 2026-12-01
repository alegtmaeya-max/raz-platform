import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, makeTrainer, sessionId, userId } from './helpers/database';

type Row = { id: string; version: number; [key: string]: unknown };
const reason = 'Independent isolated review fixture';

async function save(db: PGlite, entity: string, payload: Record<string, unknown>, version = 0) {
  return (await db.query<{ row: Row }>('select public.training_save($1,$2,$3,$4) as row', [entity, JSON.stringify(payload), version, reason])).rows[0].row;
}
async function fixture() {
  const db = await createDatabase();
  for (let n = 1; n <= 6; n++) await createUser(db, n, { mfa: n <= 4 });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
  await asUser(db, 1, { aal: 'aal2' });
  for (const [n, role] of [[2, 'training_admin'], [3, 'trainer'], [4, 'trainer']] as const) {
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(n), role, reason]);
  }
  await asUser(db, 2, { aal: 'aal2' });
  return db;
}
async function scopeFixture(db: PGlite) {
  const course = await save(db, 'course', { slug: 'scope-review', title: 'Scope review', summary: 'Independent scope review course', outcomes: [], audience: '', prerequisites: '', category_id: null });
  const offering = await save(db, 'offering', { course_id: course.id, starts_at: '2027-02-10T09:00:00Z', ends_at: '2027-02-10T12:00:00Z', registration_opens_at: '2027-01-01T09:00:00Z', registration_closes_at: '2027-02-09T09:00:00Z', delivery_mode: 'online', location: '', price_halalas: 10000, capacity: 5, attendance_threshold_bps: 8000, completion_requirements: 'Attendance required' });
  const trainer = await makeTrainer(db, 3, { display_name: 'Scoped trainer', bio: 'Public biography', specialty: 'Fixture' });
  const trainerPayload = { display_name: 'Scoped trainer', bio: 'Public biography', specialty: 'Fixture', user_id: userId(3), active: true };
  const assigned = (await db.query<{ row: Row }>('select public.training_assign_trainer($1,$2,true,$3,$4) as row', [offering.id, trainer.id, offering.version, reason])).rows[0].row;
  return { course, offering: assigned, trainer, trainerPayload };
}

test('M2 independent review: internal helpers stay inaccessible and forbidden writes have no side effects', async () => {
  const db = await fixture();
  try {
    const { offering } = await scopeFixture(db);
    const helperCalls = [
      ['private.training_terms_snapshot($1)', [offering.id]],
      ['private.training_occupied($1)', [offering.id]],
      ['private.training_offering_row($1)', [offering.id]],
      ['private.training_assert_schedule($1)', [offering.id]],
      ['private.lock_training_mutation()', []],
    ] as const;
    for (const identity of ['anon', 3, 5] as const) {
      if (identity === 'anon') await asAnon(db); else await asUser(db, identity, { aal: 'aal2', metadata: { role: 'training_admin' } });
      for (const [call, params] of helperCalls) await assert.rejects(db.query(`select ${call}`, [...params]), /permission denied/);
      await assert.rejects(save(db, 'category', { name: 'Forged category', slug: 'forged', description: '', active: true }), /permission denied|Training administration access denied/);
      for (const table of ['training_categories', 'training_trainers', 'training_sessions', 'training_assignments', 'offering_terms_versions']) {
        await assert.rejects(db.query(`select * from private.${table}`), /permission denied/);
      }
    }
    await db.exec('reset role;');
    assert.equal((await db.query("select * from private.training_categories where slug='forged'")).rows.length, 0);
    assert.equal((await db.query("select * from private.audit_events where action='training.category.create'")).rows.length, 0);
    // A mistaken table grant is contained by forced RLS, even with anon schema usage.
    await db.exec('grant select on private.training_trainers, private.offering_terms_versions to anon, authenticated;');
    for (const identity of ['anon', 2] as const) {
      if (identity === 'anon') await asAnon(db); else await asUser(db, identity, { aal: 'aal2' });
      assert.equal((await db.query('select * from private.training_trainers')).rows.length, 0);
      assert.equal((await db.query('select * from private.offering_terms_versions')).rows.length, 0);
    }
  } finally { await db.close(); }
});

test('M2 independent review: an audit failure rolls back the training record and terms snapshot', async () => {
  const db = await fixture();
  try {
    const { offering } = await scopeFixture(db);
    await db.exec('reset role;');
    const before = (await db.query<{ row: Row }>('select to_jsonb(o) as row from public.offerings o where id=$1', [offering.id])).rows[0].row;
    const termsBefore = (await db.query('select id from private.offering_terms_versions')).rows.length;
    await db.exec(`create function private.m2_review_fail_audit() returns trigger language plpgsql as $$
      begin raise exception 'Independent injected training audit failure'; end; $$;
      create trigger m2_review_fail_audit before insert on private.audit_events for each statement execute function private.m2_review_fail_audit();`);
    await asUser(db, 2, { aal: 'aal2' });
    const payload = Object.fromEntries(['course_id', 'starts_at', 'ends_at', 'registration_opens_at', 'registration_closes_at', 'delivery_mode', 'location', 'price_halalas', 'capacity', 'attendance_threshold_bps', 'completion_requirements'].map(key => [key, before[key]]));
    await assert.rejects(save(db, 'offering', { ...payload, id: offering.id, price_halalas: 20000 }, offering.version), /Independent injected training audit failure/);
    await assert.rejects(save(db, 'category', { name: 'Atomic category', slug: 'atomic', description: '', active: true }), /Independent injected training audit failure/);
    await db.exec('reset role;');
    assert.deepEqual((await db.query<{ row: Row }>('select to_jsonb(o) as row from public.offerings o where id=$1', [offering.id])).rows[0].row, before);
    assert.equal((await db.query('select id from private.offering_terms_versions')).rows.length, termsBefore);
    assert.equal((await db.query("select * from private.training_categories where slug='atomic'")).rows.length, 0);
  } finally { await db.close(); }
});

test('M2 independent review: deactivation, relinking, role revocation and session binding immediately constrain trainer context', async () => {
  const db = await fixture();
  try {
    const { offering, trainer, trainerPayload } = await scopeFixture(db);
    const read = () => db.query<{ value: { enrollment: unknown; trainers: Record<string, unknown>[] } }>('select public.training_offering_context($1) as value', [offering.id]);
    await asUser(db, 3, { aal: 'aal2' });
    const context = (await read()).rows[0].value;
    assert.equal(context.enrollment, null);
    assert.equal(context.trainers.some(t => 'user_id' in t || 'email' in t), false);
    await asUser(db, 4, { aal: 'aal2' }); await assert.rejects(read(), /Offering access denied/);
    // Password-only (aal1) trainer sessions are valid since 2026-11-15.
    await asUser(db, 3); assert.equal((await read()).rows[0].value.enrollment, null);
    await asUser(db, 3, { aal: 'aal2', session: sessionId(4) }); await assert.rejects(read(), /Offering access denied/);
    await asUser(db, 2, { aal: 'aal2' });
    const disabled = await save(db, 'trainer', { ...trainerPayload, id: trainer.id, active: false }, trainer.version);
    await asUser(db, 3, { aal: 'aal2' }); await assert.rejects(read(), /Offering access denied/);
    assert.deepEqual((await db.query<{ value: unknown[] }>('select public.training_my_offerings() as value')).rows[0].value, []);
    // Relinking is a legacy path: the target account must not already own a profile.
    await db.exec('reset role;');
    await db.query('delete from private.training_trainers where user_id=$1', [userId(4)]);
    await asUser(db, 2, { aal: 'aal2' });
    await save(db, 'trainer', { ...trainerPayload, id: trainer.id, user_id: userId(4) }, disabled.version);
    await asUser(db, 3, { aal: 'aal2' }); await assert.rejects(read(), /Offering access denied/);
    await asUser(db, 4, { aal: 'aal2' }); await read();
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,false,$3)', [userId(4), 'trainer', reason]);
    await asUser(db, 4, { aal: 'aal2', metadata: { roles: ['trainer'] } }); await assert.rejects(read(), /Offering access denied/);
    await asUser(db, 2, { aal: 'aal2' });
    await assert.rejects(db.query('select public.training_assign_trainer($1,$2,true,$3,$4)', [offering.id, trainer.id, offering.version, reason]), { code: '22023', message: /active trainer required/ });
    // Revoking the role now deactivates the profile as well, so assignment is refused at the profile check.
  } finally { await db.close(); }
});
