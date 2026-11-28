import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture } from './helpers/product';
import { asUser, userId } from './helpers/database';

async function asServiceRole(db: any) { await db.exec('reset role'); await db.exec('set role service_role'); }
const statusOf = async (db: any, where: string) => (await db.query(`select kind,status,last_error from private.notification_outbox where ${where}`)).rows as any[];

test('old queued rows and started-session reminders are expired, never claimed; fresh rows still send', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4); await f.enroll(); await f.db.exec('reset role');
    await f.db.query(`update auth.users set email='learner4@example.test',email_confirmed_at=now() where id=$1`, [userId(4)]);
    // A provider outage of 7 hours must not drop non-reminder notices; 73 hours must.
    await f.db.query(`update private.notification_outbox set created_at=now()-interval '7 hours'`);
    await f.db.query(`insert into private.notification_outbox(user_id,kind,dedupe_key,created_at) values ($1,'certificate_issued','cert:old',now()-interval '73 hours')`, [userId(4)]);
    // A reminder for a session that already started, and a fresh one for a session still ahead.
    await f.db.query(`insert into private.notification_outbox(user_id,kind,dedupe_key,payload) values
      ($1,'session_reminder','reminder:started',jsonb_build_object('starts_at',(now()-interval '1 minute')::text)),
      ($1,'session_reminder','reminder:ahead',jsonb_build_object('starts_at',(now()+interval '2 hours')::text))`, [userId(4)]);
    await asServiceRole(f.db);
    const claimed = (await f.db.query<any>(`select public.notification_claim(10) as v`)).rows[0].v;
    assert.equal(claimed.length, 2, 'the 7-hour-old enrollment notice and the upcoming reminder are delivered');
    assert.equal(claimed[0].payload.starts_at.length > 0, true);
    await f.db.exec('reset role');
    assert.equal((await statusOf(f.db, `kind='enrollment_confirmed'`))[0].status, 'sending');
    assert.equal((await statusOf(f.db, `dedupe_key='cert:old'`))[0].status, 'expired');
    assert.equal((await statusOf(f.db, `dedupe_key='reminder:started'`))[0].status, 'expired');
    assert.equal((await statusOf(f.db, `dedupe_key='reminder:ahead'`))[0].status, 'sending');
  } finally { await f.db.close(); }
});

test('a reminder that becomes stale while waiting for a retry is expired; expired rows are cleaned after 30 days and counted in health', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4); await f.enroll(); await f.db.exec('reset role');
    await f.db.query(`delete from private.notification_outbox`);
    await f.db.query(`insert into private.notification_outbox(user_id,kind,dedupe_key,payload,status,attempts,next_attempt_at) values
      ($1,'session_reminder','reminder:retry',jsonb_build_object('starts_at',(now()-interval '1 second')::text),'pending',2,now()-interval '1 minute')`, [userId(4)]);
    await asServiceRole(f.db);
    assert.equal((await f.db.query<any>(`select public.notification_claim(10) as v`)).rows[0].v.length, 0);
    await f.db.exec('reset role');
    assert.equal((await statusOf(f.db, `dedupe_key='reminder:retry'`))[0].status, 'expired');
    await asUser(f.db, 1, { aal: 'aal2' });
    const health = (await f.db.query<any>(`select public.notification_health() as v`)).rows[0].v;
    assert.equal(health.expired, 1); assert.equal(health.pending, 0);
    assert.equal(health.recent_expired.length, 1); assert.equal(health.recent_expired[0].kind, 'session_reminder');
    assert.equal(JSON.stringify(health).includes('@'), false); assert.equal('payload' in health.recent_expired[0], false);
    await f.db.exec('reset role');
    await f.db.query(`update private.notification_outbox set created_at=now()-interval '31 days'`);
    assert.equal((await f.db.query<any>(`select private.notification_cleanup() as n`)).rows[0].n, 1);
  } finally { await f.db.close(); }
});

test('the one-time activation script expires the queued backlog and leaves later rows alone', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4); await f.enroll(); await f.db.exec('reset role');
    await f.db.exec((await import('node:fs')).readFileSync('supabase/ops/notifications-activation.sql', 'utf8'));
    assert.equal((await statusOf(f.db, `kind='enrollment_confirmed'`))[0].status, 'expired');
    await f.db.query(`insert into private.notification_outbox(user_id,kind,dedupe_key) values ($1,'certificate_issued','cert:new')`, [userId(4)]);
    assert.equal((await statusOf(f.db, `dedupe_key='cert:new'`))[0].status, 'pending');
  } finally { await f.db.close(); }
});
