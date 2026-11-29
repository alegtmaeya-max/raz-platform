import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, sessionId, userId } from './helpers/database';

async function permissions(db: PGlite) {
  return (await db.query(`select p.proname,p.prosecdef,p.provolatile,p.proconfig,
    pg_get_userbyid(p.proowner) as owner,
    has_function_privilege('anon',p.oid,'EXECUTE') as anon,
    has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
    has_function_privilege('service_role',p.oid,'EXECUTE') as service_role
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private' and p.pronargs=0 and p.proname in
      ('lock_admin_mutation','lock_training_mutation','revoke_current_session')
    order by p.proname`)).rows;
}

test('authorization preflight migration preserves function privileges and account data', async () => {
  let beforePermissions: unknown;
  let beforeSubjects: unknown;
  const db = await createDatabase({ beforeMigration: async (database, filename) => {
    if (!filename.endsWith('_authorization_preflight.sql')) return;
    await createUser(database, 1, { mfa: true });
    beforePermissions = await permissions(database);
    beforeSubjects = (await database.query('select user_id,status,authz_version,created_at,updated_at,status_reason from private.access_subjects order by user_id')).rows;
  } });
  try {
    assert.ok(beforePermissions, 'Migration must be present and reached');
    assert.deepEqual(await permissions(db), beforePermissions);
    assert.deepEqual((await db.query('select user_id,status,authz_version,created_at,updated_at,status_reason from private.access_subjects order by user_id')).rows, beforeSubjects);
    await asUser(db, 1, { aal: 'aal2' });
    for (const call of ['lock_admin_mutation', 'lock_training_mutation']) {
      await assert.rejects(db.query(`select private.${call}()`), { code: '42501' });
    }
  } finally { await db.close(); }
});

test('disabled AAL1 subject can revoke a new own session exactly once without affecting another session', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2);
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated preflight fixture']);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_account_status($1,false,$2)', [userId(2), 'Disabled fixture account']);
    await db.exec('reset role;');
    await db.query("insert into auth.sessions(id,user_id,aal) values($1,$2,'aal1')", [sessionId(22), userId(2)]);
    await asUser(db, 2, { session: sessionId(22) });
    await db.query('select public.revoke_current_session()');
    await db.query('select public.revoke_current_session()');
    await asUser(db, 2, { session: sessionId(1) });
    await db.query('select public.revoke_current_session()');
    await db.exec('reset role;');
    assert.equal((await db.query('select * from private.revoked_sessions where session_id=$1', [sessionId(22)])).rows.length, 1);
    assert.equal((await db.query('select * from private.revoked_sessions where session_id=$1', [sessionId(1)])).rows.length, 0);
    const audit = (await db.query("select actor_id,session_id from private.audit_events where action='sessions.revoke_current'")).rows;
    assert.deepEqual(audit, [{ actor_id: userId(2), session_id: sessionId(22) }]);
  } finally { await db.close(); }
});
