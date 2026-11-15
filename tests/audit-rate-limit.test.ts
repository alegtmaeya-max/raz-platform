import assert from 'node:assert/strict';
import test from 'node:test';
import { asAnon, asUser, createDatabase, createUser, sessionId, userId } from './helpers/database';

async function setup() {
  const db = await createDatabase();
  for (const n of [1, 2, 3]) await createUser(db, n, { mfa: true });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated audit quota fixture']);
  await asUser(db, 1, { aal: 'aal2' });
  await db.query("select public.admin_set_role($1,'system_admin',true,$2)", [userId(2), 'Isolated audit quota fixture']);
  return db;
}

test('audit quota migration preserves existing events, function privileges and append-only protections', async () => {
  let before: unknown;
  const acl = `select n.nspname,p.proname,p.prosecdef,p.provolatile,p.proconfig,p.proacl::text
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.proname='admin_list_audit' order by n.nspname`;
  const db = await createDatabase({ beforeMigration: async (database, filename) => {
    if (!filename.endsWith('_audit_read_rate_limit.sql')) return;
    await createUser(database, 1, { mfa: true });
    await database.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated upgrade fixture']);
    before = { acl: (await database.query(acl)).rows, events: (await database.query('select * from private.audit_events')).rows };
  } });
  try {
    assert.ok(before);
    assert.deepEqual({ acl: (await db.query(acl)).rows, events: (await db.query('select * from private.audit_events')).rows }, before);
    await assert.rejects(db.query("update private.audit_events set reason='Forbidden change'"), { code: '42501' });
    await asAnon(db);
    await assert.rejects(db.query('select * from public.admin_list_audit()'), { code: '42501' });
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(db.query('select * from private.audit_events'), { code: '42501' });
  } finally { await db.close(); }
});

test('thirty reads are allowed, while later public and private RPC reads create no events', async () => {
  const db = await setup();
  try {
    for (let i = 0; i < 30; i++) assert.ok((await db.query('select * from public.admin_list_audit()')).rows.length <= 100);
    for (const schema of ['public', 'private']) await assert.rejects(db.query(`select * from ${schema}.admin_list_audit()`), { code: 'PT429' });
    // Neither ordinary administrative reads nor another administrator share this quota.
    assert.ok((await db.query('select * from public.admin_list_accounts()')).rows.length);
    await asUser(db, 2, { aal: 'aal2' });
    await db.query('select * from public.admin_list_audit()');
    await db.exec('reset role;');
    assert.deepEqual((await db.query("select actor_id,count(*)::integer as reads from private.audit_events where action='audit.read' group by actor_id order by actor_id")).rows,
      [{ actor_id: userId(1), reads: 30 }, { actor_id: userId(2), reads: 1 }]);
  } finally { await db.close(); }
});

test('another session cannot reset an actor quota, and sign-out remains available', async () => {
  const db = await setup();
  try {
    await db.exec('reset role;');
    await db.query("insert into private.audit_events(actor_id,actor_type,action,reason) select $1,'user','audit.read','Synthetic recent read' from generate_series(1,30)", [userId(1)]);
    await db.query('insert into auth.sessions(id,user_id,aal,factor_id) select $1,user_id,aal,factor_id from auth.sessions where id=$2', [sessionId(11), sessionId(1)]);
    await asUser(db, 1, { aal: 'aal2', session: sessionId(11) });
    await assert.rejects(db.query('select * from public.admin_list_audit()'), { code: 'PT429' });
    await db.query('select public.revoke_current_session()');
    await assert.rejects(db.query('select * from public.admin_list_audit()'), { code: '42501' });
    await db.exec('reset role;');
    assert.equal((await db.query('select * from private.revoked_sessions where session_id=$1', [sessionId(11)])).rows.length, 1);
    assert.equal((await db.query<{ reads: number }>("select count(*)::integer as reads from private.audit_events where action='audit.read'")).rows[0].reads, 30);
  } finally { await db.close(); }
});

test('expired read events free quota without deleting history; unrelated events do not consume it', async () => {
  const db = await setup();
  try {
    await db.exec('reset role;');
    await db.query("insert into private.audit_events(actor_id,actor_type,action,reason,created_at) select $1,'user','audit.read','Synthetic expired read',clock_timestamp()-interval '61 seconds' from generate_series(1,30)", [userId(1)]);
    await db.query("insert into private.audit_events(actor_id,actor_type,action,reason) select $1,'user','roles.grant','Synthetic other event' from generate_series(1,100)", [userId(1)]);
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await db.query('select * from public.admin_list_audit()')).rows.length, 100);
    await db.exec('reset role;');
    assert.equal((await db.query<{ reads: number }>("select count(*)::integer as reads from private.audit_events where action='audit.read'")).rows[0].reads, 31);
  } finally { await db.close(); }
});

test('unauthorized and weak-session requests fail before reading or writing audit data', async () => {
  const db = await setup();
  try {
    // A password-only administrator is a full staff session since 2026-11-15; only non-administrators are rejected here.
    for (const [n, aal] of [[3, 'aal2'], [3, 'aal1']] as const) {
      await asUser(db, n, { aal });
      await assert.rejects(db.query('select * from public.admin_list_audit()'), { code: '42501' });
    }
    await db.exec('reset role;');
    assert.equal((await db.query<{ reads: number }>("select count(*)::integer as reads from private.audit_events where action='audit.read'")).rows[0].reads, 0);
  } finally { await db.close(); }
});

test('audit reads reject stale-snapshot isolation and record wall-clock time within an older transaction', async () => {
  const db = await setup();
  try {
    for (const isolation of ['repeatable read', 'serializable']) {
      await db.exec(`begin isolation level ${isolation};`);
      await assert.rejects(db.query('select * from public.admin_list_audit()'), { code: '25000' });
      await db.exec('rollback;');
    }
    await db.exec('begin; select pg_sleep(0.01);');
    await db.query('select * from public.admin_list_audit()');
    await db.exec('reset role;');
    assert.equal((await db.query<{ wall_clock: boolean }>("select bool_and(created_at > transaction_timestamp()) as wall_clock from private.audit_events where action='audit.read'")).rows[0].wall_clock, true);
    await db.exec('commit;');
  } finally { await db.close(); }
});

test('PostgREST rollback preferences cannot return audit rows without spending the quota', async () => {
  const db = await setup();
  try {
    for (const prefer of ['tx=rollback', 'return=representation, tx=rollback', 'TX = ROLLBACK , count=exact', 'tx=rollback,tx=commit']) {
      await db.query("select set_config('request.headers',$1,false)", [JSON.stringify({ prefer })]);
      await assert.rejects(db.query('select * from public.admin_list_audit()'), { code: '22023' });
    }
    await db.exec('reset role;');
    assert.equal((await db.query<{ reads: number }>("select count(*)::integer as reads from private.audit_events where action='audit.read'")).rows[0].reads, 0);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query("select set_config('request.headers',$1,false)", [JSON.stringify({ prefer: 'tx=commit,return=representation' })]);
    await db.query('select * from public.admin_list_audit()');
  } finally { await db.close(); }
});
