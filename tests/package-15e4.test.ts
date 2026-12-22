import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { asUser } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const audit = async (db: Fixture['db'], action: string) => {
  await db.exec('reset role');
  return (await db.query<{ details: Record<string, any>; reason: string }>('select details, reason from private.audit_events where action=$1 order by created_at desc', [action])).rows;
};
const offeringsOf = async (db: Fixture['db']) => { await db.exec('reset role'); return (await db.query<{ id: string; status: string; version: number }>('select id,status,version from public.offerings order by created_at,id')).rows; };
/** A second offering of the fixture course, kept as a draft with one session. */
async function secondOffering(f: Fixture) {
  await asUser(f.db, 2, { aal: 'aal2' });
  const save = (entity: string, payload: object) => rpc(f.db, 'training_save($1,$2,0)', [entity, JSON.stringify(payload)]);
  const offering = await save('offering', { course_id: f.course.id, starts_at: '2099-03-10T09:00:00Z', ends_at: '2099-03-10T13:00:00Z', registration_opens_at: '2020-01-01T00:00:00Z',
    registration_closes_at: '2099-03-09T23:00:00Z', delivery_mode: 'online', location: '', price_halalas: 0, capacity: 5, attendance_threshold_bps: 8000, completion_requirements: 'Attend the required sessions.' });
  await save('session', { offering_id: offering.id, title: 'Second offering session', starts_at: '2099-03-10T09:00:00Z', ends_at: '2099-03-10T11:00:00Z', active: true });
  return offering as { id: string; version: number };
}
const trainerIsAssigned = async (db: Fixture['db'], offering: string, trainer: string) => {
  await db.exec('reset role');
  return (await db.query<{ active: boolean }>('select active from private.training_assignments where offering_id=$1 and trainer_id=$2', [offering, trainer])).rows[0]?.active === true;
};

test('bulk assign gives one trainer to several offerings, bumps each version, and writes per-offering and summary audit entries', async () => {
  const f = await productFixture();
  const second = await secondOffering(f);
  await asUser(f.db, 2, { aal: 'aal2' });
  const before = await offeringsOf(f.db);
  const result = await rpc(f.db, 'training_bulk_offerings($1,$2,$3,$4)', ['assign_trainer', [f.offering.id, second.id, second.id], f.trainer.id, 'إسناد جماعي للاختبار']);
  assert.deepEqual(result, { action: 'assign_trainer', count: 2 });
  assert.ok(await trainerIsAssigned(f.db, second.id, f.trainer.id));
  const after = await offeringsOf(f.db);
  for (const row of after.filter(r => [f.offering.id, second.id].includes(r.id))) assert.equal(row.version, before.find(b => b.id === row.id)!.version + 1);
  const summary = await audit(f.db, 'training.offerings.bulk');
  assert.equal(summary.length, 1);
  assert.equal(summary[0].details.count, 2);
  assert.equal(summary[0].details.offering_ids.length, 2);
  assert.equal(summary[0].reason, 'إسناد جماعي للاختبار');
  assert.equal((await audit(f.db, 'training.trainer.assign')).filter(a => a.reason === 'إسناد جماعي للاختبار').length, 2);
});

test('bulk close is all or nothing: a draft offering in the list leaves every offering untouched', async () => {
  const f = await productFixture();
  const second = await secondOffering(f);
  await asUser(f.db, 2, { aal: 'aal2' });
  const before = await offeringsOf(f.db);
  await assert.rejects(rpc(f.db, 'training_bulk_offerings($1,$2,null,$3)', ['close_registration', [f.offering.id, second.id], 'محاولة']), { code: '22023', message: /Only published offerings/ });
  assert.deepEqual(await offeringsOf(f.db), before);
  assert.equal((await audit(f.db, 'training.offerings.bulk')).length, 0);
  await asUser(f.db, 2, { aal: 'aal2' });
  assert.deepEqual(await rpc(f.db, 'training_bulk_offerings($1,$2,null,$3)', ['close_registration', [f.offering.id], 'إغلاق']), { action: 'close_registration', count: 1 });
  assert.equal((await offeringsOf(f.db)).find(r => r.id === f.offering.id)!.status, 'closed');
});

test('the function checks input, permission and the reason', async () => {
  const f = await productFixture();
  const second = await secondOffering(f);
  await asUser(f.db, 2, { aal: 'aal2' });
  const call = (action: string, ids: string[], trainer: string | null, reason: string | null) => rpc(f.db, 'training_bulk_offerings($1,$2,$3,$4)', [action, ids, trainer, reason]);
  await assert.rejects(call('delete', [second.id], null, 'x'), { code: '22023', message: /Unsupported bulk action/ });
  await assert.rejects(call('assign_trainer', [], f.trainer.id, 'x'), { code: '22023', message: /Between 1 and 25/ });
  await assert.rejects(call('assign_trainer', Array.from({ length: 26 }, () => randomUUID()), f.trainer.id, 'x'), { code: '22023', message: /Between 1 and 25/ });
  await assert.rejects(call('assign_trainer', [second.id], null, 'x'), { code: '22023', message: /trainer is required/ });
  await assert.rejects(call('assign_trainer', [randomUUID()], f.trainer.id, 'x'), { code: '22023', message: /Offering unavailable/ });
  // Without a reason the wrapper writes the automatic Arabic reason, so the call succeeds and the audit entry carries it.
  assert.equal((await call('assign_trainer', [second.id], f.trainer.id, null)).count, 1);
  assert.match((await audit(f.db, 'training.offerings.bulk'))[0].reason, /^سجل تلقائي/);
  for (const user of [3, 5]) { // an assigned trainer and a learner have neither permission
    await asUser(f.db, user, { aal: user === 3 ? 'aal2' : undefined });
    await assert.rejects(call('assign_trainer', [second.id], f.trainer.id, 'x'), { code: '42501' });
    await assert.rejects(call('close_registration', [f.offering.id], null, 'x'), { code: '42501' });
  }
});

test('grants: only signed-in users can call it, nobody else', async () => {
  const f = await productFixture();
  await f.db.exec('reset role');
  const rows = (await f.db.query<{ schema: string; roles: string }>(`select n.nspname as schema, (select string_agg(r.rolname,',' order by r.rolname) from pg_roles r
    where r.rolname in ('anon','authenticated','service_role') and has_function_privilege(r.oid,p.oid,'execute')) as roles
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname='training_bulk_offerings' order by 1`)).rows;
  assert.deepEqual(rows, [{ schema: 'private', roles: 'authenticated' }, { schema: 'public', roles: 'authenticated' }]);
});
