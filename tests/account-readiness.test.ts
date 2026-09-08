import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';

const reason = 'Isolated account readiness regression';
type Account = { user_id: string; full_name: string; email: string; status: string; roles: string[]; created_at: string };
type AccountPage = { accounts: Account[]; total: number; page: number; page_size: number };
async function search(db: PGlite, text = '', page = 1, size = 25) {
  return (await db.query<{ value: AccountPage }>('select public.admin_search_accounts($1,$2,$3) as value', [text, page, size])).rows[0].value;
}
async function fixture(secondMfa = true) {
  const db = await createDatabase();
  await createUser(db, 1, { mfa: true });
  await createUser(db, 2, { mfa: secondMfa });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
  await asUser(db, 1, { aal: 'aal2' });
  await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'system_admin', reason]);
  return db;
}

test('last administrator stays protected when the other administrator cannot use Auth', async () => {
  const db = await fixture();
  try {
    for (const ineligible of [
      "banned_until='infinity'", "deleted_at=now()", 'email_confirmed_at=null',
      "email='   '", 'email=null', 'is_anonymous=true',
    ]) {
      await db.exec('reset role;');
      await db.query("update auth.users set banned_until=null,deleted_at=null,email_confirmed_at=now(),email='fixture2@example.test',is_anonymous=false where id=$1", [userId(2)]);
      await db.query(`update auth.users set ${ineligible} where id=$1`, [userId(2)]);
      const auditsBefore = (await db.query('select id from private.audit_events')).rows.length;
      await asUser(db, 1, { aal: 'aal2' });
      await assert.rejects(db.query('select public.admin_set_role($1,$2,false,$3)', [userId(1), 'system_admin', reason]), /last active system administrator/);
      await assert.rejects(db.query('select public.admin_set_account_status($1,false,$2)', [userId(1), reason]), /last active system administrator/);
      await db.exec('reset role;');
      assert.equal((await db.query('select id from private.audit_events')).rows.length, auditsBefore);
      assert.equal((await db.query<{ status: string }>('select status from private.access_subjects where user_id=$1', [userId(1)])).rows[0].status, 'active');
      assert.equal((await db.query<{ revoked_at: unknown }>("select revoked_at from private.staff_role_grants where user_id=$1 and role_name='system_admin'", [userId(1)])).rows[0].revoked_at, null);
    }
  } finally { await db.close(); }
});

test('eligible administrators may enroll MFA later and an expired provider ban is not a permanent lockout', async () => {
  const db = await fixture(false);
  try {
    await db.exec('reset role;');
    await db.query("update auth.users set banned_until=now()-interval '1 minute' where id=$1", [userId(2)]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,false,$3)', [userId(1), 'system_admin', reason]);
    await db.exec('reset role;');
    assert.deepEqual((await db.query<{ id: string }>('select private.eligible_system_administrators() as id')).rows.map(row => row.id), [userId(2)]);
    assert.equal((await db.query("select id from private.audit_events where action='roles.revoke'")).rows.length, 1);
    await asUser(db, 2);
    await assert.rejects(search(db), /Administrative access denied/);
  } finally { await db.close(); }
});

test('an eligible administrator can still remove or disable an already ineligible administrator', async () => {
  const db = await fixture();
  try {
    await db.exec('reset role;');
    await db.query("update auth.users set banned_until='infinity' where id=$1", [userId(2)]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,false,$3)', [userId(2), 'system_admin', reason]);
    await db.query('select public.admin_set_account_status($1,false,$2)', [userId(2), reason]);
    await db.exec('reset role;');
    assert.deepEqual((await db.query<{ id: string }>('select private.eligible_system_administrators() as id')).rows.map(row => row.id), [userId(1)]);
    assert.equal((await db.query("select id from private.audit_events where action in ('roles.revoke','accounts.disable')")).rows.length, 2);
  } finally { await db.close(); }
});

test('administrator eligibility changes retain recent MFA and atomic audit rollback', async () => {
  const db = await fixture();
  try {
    await asUser(db, 1, { aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) - 1800 }] });
    await assert.rejects(db.query('select public.admin_set_role($1,$2,false,$3)', [userId(2), 'system_admin', reason]), /Recent MFA/);
    // Read-only account search still works at AAL2 without asking for fresh step-up.
    assert.equal((await search(db)).total, 2);
    await db.exec('reset role;');
    await db.exec(`create function private.account_readiness_audit_failure() returns trigger language plpgsql as $$
      begin raise exception 'Isolated audit failure'; end; $$;
      create trigger account_readiness_audit_failure before insert on private.audit_events for each statement execute function private.account_readiness_audit_failure();`);
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(db.query('select public.admin_set_role($1,$2,false,$3)', [userId(2), 'system_admin', reason]), /Isolated audit failure/);
    await assert.rejects(db.query('select public.admin_set_account_status($1,false,$2)', [userId(2), reason]), /Isolated audit failure/);
    await db.exec('reset role;');
    assert.equal((await db.query('select private.eligible_system_administrators()')).rows.length, 2);
    assert.equal((await db.query('select * from private.revoked_sessions')).rows.length, 0);
  } finally { await db.close(); }
});

test('account search reaches the oldest account beyond the legacy 200-row window with stable pages', async () => {
  const db = await fixture();
  try {
    await db.exec('reset role;');
    for (let n = 3; n <= 201; n++) await createUser(db, n);
    // Deliberate timestamp ties verify the user_id tie-breaker rather than insertion timing.
    await db.exec("update private.access_subjects set created_at='2060-01-01T00:00:00Z';");
    await db.query("update private.access_subjects set created_at='2059-01-01T00:00:00Z' where user_id=$1", [userId(1)]);
    await asUser(db, 1, { aal: 'aal2' });
    const legacy = await db.query<{ user_id: string }>('select * from public.admin_list_accounts()');
    assert.equal(legacy.rows.length, 200);
    assert.equal(legacy.rows.some(row => row.user_id === userId(1)), false);
    const ids: string[] = [];
    for (let page = 1; page <= 9; page++) {
      const result = await search(db, '', page);
      assert.equal(result.total, 201); assert.equal(result.page, page); assert.equal(result.page_size, 25);
      assert.ok(result.accounts.length <= 25);
      ids.push(...result.accounts.map(account => account.user_id));
    }
    assert.equal(new Set(ids).size, 201); assert.equal(ids.length, 201); assert.equal(ids.at(-1), userId(1));
    assert.equal((await search(db, 'FIXTURE1@EXAMPLE.TEST')).accounts[0].user_id, userId(1));
    assert.equal((await search(db, userId(1).toUpperCase())).accounts[0].user_id, userId(1));
    const farPage = await search(db, '', 2147483647, 100);
    assert.deepEqual(farPage.accounts, []); assert.equal(farPage.total, 201);
  } finally { await db.close(); }
});

test('account search is literal, bounded, and exposes only the existing account fields', async () => {
  const db = await fixture();
  try {
    await db.exec('reset role;');
    await db.query('update public.profiles set full_name=$1 where id=$2', ['اختبار %_\\ اسمي', userId(1)]);
    await asUser(db, 1, { aal: 'aal2' });
    for (const literal of ['%', '_', '\\', '%_\\', 'اسمي']) {
      const result = await search(db, literal);
      assert.equal(result.total, 1, literal); assert.equal(result.accounts[0].user_id, userId(1));
    }
    assert.equal((await search(db, "' OR 1=1 --")).total, 0);
    assert.deepEqual(Object.keys((await search(db)).accounts[0]).sort(), ['user_id', 'full_name', 'email', 'status', 'roles', 'created_at'].sort());
    for (const [text, page, size] of [['x'.repeat(161), 1, 25], ['', 0, 25], ['', -1, 25], ['', 1, 0], ['', 1, 101], [null, 1, 25], ['', null, 25], ['', 1, null]]) {
      await assert.rejects(db.query('select public.admin_search_accounts($1,$2,$3)', [text, page, size]), /Invalid account search or page/);
    }
    assert.equal((await db.query<{ value: AccountPage }>('select public.admin_search_accounts() as value')).rows[0].value.page_size, 25);
  } finally { await db.close(); }
});

test('account search rejects anonymous, nonadministrative, AAL1 and revoked sessions; helper stays private', async () => {
  const db = await fixture();
  try {
    await db.exec('reset role;'); await createUser(db, 3, { mfa: true });
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(3), 'training_admin', reason]);
    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(search(db), /Administrative access denied/);
    await assert.rejects(db.query('select private.eligible_system_administrators()'), /permission denied/);
    await asUser(db, 1);
    await assert.rejects(search(db), /Administrative access denied/);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.revoke_current_session()');
    await assert.rejects(search(db), /Administrative access denied/);
    await asAnon(db);
    await assert.rejects(search(db), /permission denied/);
    await assert.rejects(db.query('select private.eligible_system_administrators()'), /permission denied/);
    await db.exec('reset role; set role service_role;');
    await assert.rejects(search(db), /permission denied/);
  } finally { await db.close(); }
});
