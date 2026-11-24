import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asUser, createUser, userId } from './helpers/database';

const outbox = async (db: import('@electric-sql/pglite').PGlite, where = 'true') => (await db.query<any>(`select * from private.notification_outbox where ${where} order by created_at,id`)).rows;
async function confirmEmail(db: any, n: number) {
  await db.exec('reset role');
  await db.query(`update auth.users set email=$1,email_confirmed_at=now() where id=$2`, [`learner${n}@example.test`, userId(n)]);
}
async function asServiceRole(db: any) { await db.exec('reset role'); await db.exec('set role service_role'); }

test('enrollment and support reply enqueue exactly one notification each, keyed by user id', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4); await f.enroll();
    await f.db.exec('reset role');
    const rows = await outbox(f.db, `kind='enrollment_confirmed'`);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, userId(4));
    assert.equal(rows[0].payload.course_title, 'Product course');
    assert.equal(JSON.stringify(rows[0]).includes('@'), false, 'no address stored in the outbox');
    // The dedupe key blocks a second enqueue for the same event.
    await f.db.query(`select private.notification_enqueue($1,'enrollment_confirmed',$2,'{}')`, [userId(4), rows[0].dedupe_key]);
    assert.equal((await outbox(f.db, `kind='enrollment_confirmed'`)).length, 1);

    await createUser(f.db, 6, { mfa: true }); await asUser(f.db, 1, { aal: 'aal2' });
    await rpc(f.db, 'admin_set_role($1,$2,true,$3)', [userId(6), 'support', 'Assign fixture support role']);
    await asUser(f.db, 4); const ticket = randomUUID();
    await rpc(f.db, 'support_create($1,$2,$3)', [ticket, 'A question', 'Private details']);
    await asUser(f.db, 6, { aal: 'aal2' }); await rpc(f.db, 'support_claim($1,1)', [ticket]);
    await rpc(f.db, 'support_reply($1,$2,$3,true)', [ticket, randomUUID(), 'Support response']);
    await f.db.exec('reset role');
    const support = await outbox(f.db, `kind='support_replied'`);
    assert.equal(support.length, 1); assert.equal(support[0].user_id, userId(4));
    assert.equal(JSON.stringify(support[0].payload).includes('Private details'), false);
  } finally { await f.db.close(); }
});

test('claim resolves confirmed emails only, locks rows, retries with backoff and ends in permanent failure', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4); await f.enroll();
    await f.db.exec('reset role');
    await f.db.query('update auth.users set email_confirmed_at=null where id=$1',[userId(4)]);
    // Unconfirmed address: row is claimed but carries no email, so the sender must skip delivery.
    await asServiceRole(f.db);
    let claimed = (await f.db.query<any>(`select public.notification_claim(10) as v`)).rows[0].v;
    assert.equal(claimed.length, 1); assert.equal(claimed[0].email, null);
    assert.equal((await f.db.query<any>(`select public.notification_claim(10) as v`)).rows[0].v.length, 0, 'locked rows are not claimed twice');
    await f.db.query(`select public.notification_complete($1,false,'no confirmed email',false)`, [claimed[0].id]);
    await f.db.exec('reset role');
    let row = (await outbox(f.db))[0];
    assert.equal(row.status, 'pending'); assert.ok(new Date(row.next_attempt_at).getTime() > Date.now() + 60_000);

    await confirmEmail(f.db, 4);
    await f.db.query(`update private.notification_outbox set next_attempt_at=now()`);
    await asServiceRole(f.db);
    claimed = (await f.db.query<any>(`select public.notification_claim(10) as v`)).rows[0].v;
    assert.equal(claimed[0].email, 'learner4@example.test'); assert.equal(claimed[0].attempts, 2);
    await f.db.query(`select public.notification_complete($1,true)`, [claimed[0].id]);
    await f.db.exec('reset role');
    row = (await outbox(f.db))[0]; assert.equal(row.status, 'sent'); assert.ok(row.sent_at);

    // Permanent failure and the retry ceiling both end in a visible failed state.
    await f.db.query(`update private.notification_outbox set status='pending',attempts=0,sent_at=null,next_attempt_at=now()`);
    await asServiceRole(f.db);
    claimed = (await f.db.query<any>(`select public.notification_claim(10) as v`)).rows[0].v;
    await f.db.query(`select public.notification_complete($1,false,'provider rejected the address',true)`, [claimed[0].id]);
    await f.db.exec('reset role');
    row = (await outbox(f.db))[0]; assert.equal(row.status, 'failed'); assert.equal(row.last_error, 'provider rejected the address');
  } finally { await f.db.close(); }
});

test('crashed sender rows return to the queue and cleanup removes only old finished rows', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4); await f.enroll(); await f.db.exec('reset role');
    await confirmEmail(f.db, 4);
    await asServiceRole(f.db);
    await f.db.query(`select public.notification_claim(10)`);
    await f.db.exec('reset role');
    await f.db.query(`update private.notification_outbox set locked_until=now()-interval '1 minute'`);
    await asServiceRole(f.db);
    assert.equal((await f.db.query<any>(`select public.notification_claim(10) as v`)).rows[0].v.length, 1);
    await f.db.exec('reset role');
    await f.db.query(`update private.notification_outbox set status='sent',created_at=now()-interval '31 days'`);
    assert.equal((await f.db.query<any>(`select private.notification_cleanup() as n`)).rows[0].n, 1);
  } finally { await f.db.close(); }
});

test('session reminders are enqueued once per learner and only for sessions within 24 hours', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4); await f.enroll(); await f.db.exec('reset role');
    assert.equal((await f.db.query<any>(`select private.notification_enqueue_session_reminders() as n`)).rows[0].n, 0, 'fixture session is far in the future');
    await f.db.query(`alter table private.training_sessions disable trigger user`);
    await f.db.query(`update private.training_sessions set starts_at=now()+interval '3 hours',ends_at=now()+interval '5 hours'`);
    assert.equal((await f.db.query<any>(`select private.notification_enqueue_session_reminders() as n`)).rows[0].n, 1);
    assert.equal((await f.db.query<any>(`select private.notification_enqueue_session_reminders() as n`)).rows[0].n, 0);
  } finally { await f.db.close(); }
});

test('only service_role may claim; learners cannot read the outbox; admins see counts without addresses', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4); await f.enroll();
    await assert.rejects(f.db.query(`select public.notification_claim(5)`), { code: '42501' });
    await assert.rejects(f.db.query(`select * from private.notification_outbox`), { code: '42501' });
    await assert.rejects(rpc(f.db, 'notification_health()'), { code: '42501' });
    await asUser(f.db, 2, { aal: 'aal2' });
    const health = await rpc(f.db, 'notification_health()');
    assert.equal(health.pending, 1); assert.equal(health.failed, 0);
    assert.equal(JSON.stringify(health).includes('@'), false);
  } finally { await f.db.close(); }
});
