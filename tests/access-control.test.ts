import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asAnon, asUser, context, createDatabase, createUser, factorId, sessionId, userId } from './helpers/database';
import type { PGlite } from '@electric-sql/pglite';

async function grant(db: PGlite, target: number, role: string, enabled = true, reason = 'Approved fixture role change') {
  return db.query('select public.admin_set_role($1,$2,$3,$4)', [userId(target), role, enabled, reason]);
}

async function staffFixture() {
  const db = await createDatabase();
  for (let n = 1; n <= 9; n++) await createUser(db, n, { mfa: n <= 6, verified: n !== 8 });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Approved isolated fixture administrator']);
  await asUser(db, 1, { aal: 'aal2' });
  for (const [n, role] of [[2, 'system_admin'], [3, 'trainer'], [4, 'support'], [5, 'finance'], [6, 'training_admin']] as const) {
    await grant(db, n, role);
  }
  return db;
}

test('M1 bootstrap is explicit, one-time and unavailable to application roles', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 8, { verified: false });
    await assert.rejects(db.query('select private.bootstrap_first_admin($1,$2)', [userId(8), 'Unverified fixture']), /verified employee/);
    await assert.rejects(db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), ' ']), /Reason/);
    await asUser(db, 1);
    await assert.rejects(db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Forged bootstrap']), /permission denied/);
    await db.exec('reset role;');
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Operator approval reference fixture-1']);
    await assert.rejects(db.query('select private.bootstrap_first_admin($1,$2)', [userId(8), 'Second bootstrap attempt']), /already bootstrapped/);
    const audit = (await db.query<{ actor_id: string | null; actor_type: string; target_user_id: string }>(
      "select actor_id,actor_type,target_user_id from private.audit_events where action='roles.bootstrap'",
    )).rows;
    assert.deepEqual(audit, [{ actor_id: null, actor_type: 'operator', target_user_id: userId(1) }]);
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(grant(db, 1, 'system_admin', false), /last active system administrator/);
    await assert.rejects(db.query('select public.admin_set_account_status($1,false,$2)', [userId(1), 'Disable sole admin']), /last active system administrator/);
    assert.deepEqual((await context(db)).roles, ['system_admin']);
  } finally { await db.close(); }
});

test('M1 role matrix denies private tables and admin RPCs; metadata never grants authority', async () => {
  const db = await staffFixture();
  try {
    await asAnon(db);
    for (const rpc of ['access_context', 'admin_list_accounts', 'admin_list_audit', 'revoke_current_session']) {
      await assert.rejects(db.query(`select public.${rpc}()`), /permission denied/);
    }
    for (const n of [3, 4, 5, 6, 7]) {
      await asUser(db, n, { aal: 'aal2', metadata: { role: 'system_admin', roles: ['system_admin'], is_admin: true } });
      await assert.rejects(db.query('select public.admin_list_accounts()'), /Administrative access denied/);
      await assert.rejects(db.query('select public.admin_list_audit()'), /Administrative access denied/);
      await assert.rejects(grant(db, n, 'system_admin'), /Administrative access denied/);
      assert.equal((await context(db)).roles.includes('system_admin'), false);
      assert.equal((await db.query('select * from public.profiles')).rows.length, 1);
    }
    await asUser(db, 1, { aal: 'aal2' });
    for (const table of ['access_subjects', 'staff_role_grants', 'audit_events', 'revoked_sessions', 'offering_trainers', 'bootstrap_history']) {
      await assert.rejects(db.query(`select * from private.${table}`), /permission denied/);
      await assert.rejects(db.query(`delete from private.${table}`), /permission denied/);
    }
    await assert.rejects(db.query("select private.write_audit('roles.grant',$1,'Fake actor')", [userId(7)]), /permission denied/);
    await assert.rejects(db.query('select private.lock_admin_mutation()'), /permission denied/);
    await assert.rejects(grant(db, 8, 'support'), /verified employee/);
    await assert.rejects(grant(db, 7, 'owner'), /Invalid role/);
    await assert.rejects(grant(db, 7, 'support', true, ' '), /Reason/);
    const accounts = await db.query<{ user_id: string; email: string; roles: string[] }>('select * from public.admin_list_accounts()');
    assert.equal(accounts.rows.length, 9);
    assert.equal(accounts.rows.find((row) => row.user_id === userId(3))?.roles[0], 'trainer');
    // A drifted SELECT grant still cannot bypass private RLS.
    await db.exec('reset role; grant select on private.staff_role_grants to authenticated;');
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await db.query('select * from private.staff_role_grants')).rows.length, 0);
    await assert.rejects(db.query("update public.offerings set price_halalas=0"), /permission denied/);
  } finally { await db.close(); }
});

test('M1 MFA requires verified email, current session TOTP and recent trusted AMR for writes', async () => {
  const db = await staffFixture();
  try {
    await asUser(db, 1);
    assert.deepEqual((await context(db)).roles, ['system_admin']);
    assert.equal((await context(db)).staff_verified, false);
    await assert.rejects(db.query('select public.admin_list_accounts()'), /Administrative access denied/);
    await asUser(db, 1, { aal: 'aal2', amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) - 901 }] });
    assert.equal((await context(db)).staff_verified, true);
    assert.equal((await context(db)).mfa_recent, false);
    assert.equal((await db.query('select * from public.admin_list_accounts()')).rows.length, 9);
    await assert.rejects(grant(db, 7, 'support'), /Recent MFA/);
    for (const amr of [null, {}, [], [{ method: 'token_refresh', timestamp: Math.floor(Date.now() / 1000) }],
      [{ method: 'totp', timestamp: '1700000000' }], [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) + 60 }]]) {
      // null must be a literal missing/invalid claim, without helper defaulting.
      await asUser(db, 1, { aal: 'aal2', amr: amr ?? {} });
      assert.equal((await context(db)).mfa_recent, false);
      await assert.rejects(grant(db, 7, 'support'), /Recent MFA/);
    }
    await asUser(db, 1, { aal: 'aal2' });
    await grant(db, 7, 'support');
    await db.exec('reset role;');
    // Another verified TOTP cannot rescue the removed factor tied to this session.
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status) values($1,$2,'totp','verified')", [factorId(99), userId(1)]);
    await db.query('delete from auth.mfa_factors where id=$1', [factorId(1)]);
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await context(db)).staff_verified, false);
    await assert.rejects(db.query('select public.admin_list_accounts()'), /Administrative access denied/);
    await db.exec('reset role;');
    await db.query('update auth.users set email_confirmed_at=null where id=$1', [userId(2)]);
    await asUser(db, 2, { aal: 'aal2' });
    assert.equal((await context(db)).staff_verified, false);
    await assert.rejects(grant(db, 7, 'finance'), /Administrative access denied/);
  } finally { await db.close(); }
});

test('M1 role revocation is fresh with retained claims and preserves learner access', async () => {
  const db = await staffFixture();
  try {
    await grant(db, 2, 'finance');
    await grant(db, 2, 'system_admin', false);
    await asUser(db, 2, { aal: 'aal2' });
    assert.deepEqual((await context(db)).roles, ['finance']);
    await assert.rejects(grant(db, 7, 'support'), /Administrative access denied/);
    assert.equal((await db.query('select * from public.profiles')).rows.length, 1);
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(grant(db, 1, 'system_admin', false), /last active system administrator/);
    await db.exec('begin isolation level repeatable read;');
    await assert.rejects(grant(db, 7, 'support'), /read committed isolation/);
    await db.exec('rollback;');
    // PostgreSQL lock functions and post-lock recheck run here, but PGlite has one
    // connection: this assertion is not evidence of a multi-connection race test.
  } finally { await db.close(); }
});

test('M1 invalid/deleted/expired/banned sessions fail closed for all existing private learner reads', async () => {
  const db = await staffFixture();
  try {
    await db.exec(`reset role;
      insert into public.courses(id,slug,title,summary,status) values
        ('10000000-0000-4000-8000-000000000001','published','Published fixture','Published fixture course','published'),
        ('10000000-0000-4000-8000-000000000002','archived','Archived fixture','Archived fixture course','archived');
      insert into public.offerings(id,course_id,starts_at,ends_at,delivery_mode,price_halalas,capacity,status) values
        ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','2027-01-01','2027-01-02','online',0,20,'published'),
        ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','2027-01-01','2027-01-02','online',0,20,'archived');
      insert into public.enrollments(learner_id,offering_id,status) values
        ('00000000-0000-4000-8000-000000000007','20000000-0000-4000-8000-000000000002','active');
    `);
    const privateHidden = async () => {
      assert.equal((await db.query('select * from public.profiles')).rows.length, 0);
      assert.equal((await db.query('select * from public.enrollments')).rows.length, 0);
      assert.equal((await db.query('select * from public.courses')).rows.length, 1);
      assert.equal((await db.query('select * from public.offerings')).rows.length, 1);
      assert.equal((await db.query("update public.profiles set full_name='Blocked' returning id")).rows.length, 0);
    };
    await asUser(db, 7);
    assert.equal((await db.query('select * from public.courses')).rows.length, 2);
    for (const session of [null, 'malformed', sessionId(1), sessionId(99)]) {
      await asUser(db, 7, { session });
      assert.equal((await context(db)).session_valid, false);
      await privateHidden();
    }
    await db.exec('reset role;');
    await db.query("update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=$1", [sessionId(7)]);
    await asUser(db, 7); await privateHidden();
    await db.exec('reset role;');
    await db.query('update auth.sessions set not_after=null where id=$1', [sessionId(7)]);
    await db.query("update auth.users set banned_until=clock_timestamp()+interval '1 day' where id=$1", [userId(7)]);
    await asUser(db, 7); await privateHidden();
    await db.exec('reset role;');
    await db.query('update auth.users set banned_until=null where id=$1', [userId(7)]);
    await db.query('delete from auth.sessions where id=$1', [sessionId(7)]);
    await asUser(db, 7); await privateHidden();
    await db.exec('reset role;');
    await db.query('insert into auth.sessions(id,user_id,aal) values($1,$2,$3)', [sessionId(7), userId(7), 'aal1']);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_account_status($1,false,$2)', [userId(7), 'Suspended fixture account']);
    await asUser(db, 7); await privateHidden();
    assert.equal((await context(db)).status, 'disabled');
    await db.query('select public.revoke_current_session()');
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_account_status($1,true,$2)', [userId(7), 'Restored fixture account']);
    await asUser(db, 7); await privateHidden(); // Enabling never revives revoked sessions.
  } finally { await db.close(); }
});

test('M1 revocation is idempotent and affects current sessions while allowing future sign-in', async () => {
  const db = await staffFixture();
  try {
    await asUser(db, 7);
    await db.query('select public.revoke_current_session()');
    await db.query('select public.revoke_current_session()');
    assert.equal((await context(db)).session_valid, false);
    await db.exec('reset role;');
    assert.equal((await db.query("select * from private.audit_events where action='sessions.revoke_current'")).rows.length, 1);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_revoke_sessions($1,$2)', [userId(2), 'Revoked retained fixture sessions']);
    await asUser(db, 2, { aal: 'aal2' });
    assert.equal((await context(db)).session_valid, false);
    await assert.rejects(db.query('select public.admin_list_accounts()'), /Administrative access denied/);
    await db.exec('reset role;');
    await db.query("insert into auth.sessions(id,user_id,aal,factor_id) values($1,$2,'aal2',$3)", [sessionId(22), userId(2), factorId(2)]);
    await asUser(db, 2, { aal: 'aal2', session: sessionId(22) });
    assert.equal((await context(db)).staff_verified, true);
    assert.equal((await db.query('select * from public.admin_list_accounts()')).rows.length, 9);
    // A fabricated cross-user session claim cannot revoke its legitimate owner.
    await asUser(db, 7, { session: sessionId(1) });
    await db.query('select public.revoke_current_session()');
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await context(db)).session_valid, true);
  } finally { await db.close(); }
});

test('M1 audit uses authenticated actor, stays append-only and rolls back changes on audit failure', async () => {
  const db = await staffFixture();
  try {
    await grant(db, 7, 'support', true, 'Specific fixture approval');
    const audit = await db.query<{ actor_id: string; target_user_id: string; reason: string; details: unknown }>('select * from public.admin_list_audit()');
    const event = audit.rows.find((row) => row.reason === 'Specific fixture approval');
    assert.equal(event?.actor_id, userId(1));
    assert.equal(event?.target_user_id, userId(7));
    assert.deepEqual(event?.details, { role: 'support', before: false, after: true });
    assert.equal(audit.rows.some((row: unknown) => (row as { action: string }).action === 'audit.read'), true);
    await db.exec('reset role;');
    await assert.rejects(db.query("update private.audit_events set reason='Overwrite history'"), /append-only/);
    await assert.rejects(db.query('delete from private.audit_events'), /append-only/);
    await assert.rejects(db.query('truncate private.audit_events'), /append-only/);
    // Deliberate isolated fault injection: successful role write must roll back.
    await db.exec(`create function private.test_fail_audit() returns trigger language plpgsql as $$
      begin raise exception 'Injected audit failure'; end; $$;
      create trigger test_audit_failure before insert on private.audit_events
      for each statement execute function private.test_fail_audit();`);
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(grant(db, 9, 'finance'), /Injected audit failure/);
    await db.exec('reset role;');
    assert.equal((await db.query('select * from private.staff_role_grants where user_id=$1', [userId(9)])).rows.length, 0);
    await db.exec(`drop trigger test_audit_failure on private.audit_events;
      insert into private.audit_events(actor_type,action,reason)
      select 'operator','fixture.volume','Bounded result fixture' from generate_series(1,110);`);
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await db.query('select * from public.admin_list_audit()')).rows.length, 100);
  } finally { await db.close(); }
});

test('M1 trainer foundation is scoped to assigned offering and current role', async () => {
  const db = await staffFixture();
  try {
    await db.exec(`reset role;
      insert into public.courses(id,slug,title,summary,status) values
        ('10000000-0000-4000-8000-000000000001','trainer-fixture','Trainer fixture','Trainer fixture course','draft');
      insert into public.offerings(id,course_id,starts_at,ends_at,delivery_mode,price_halalas,capacity,status) values
        ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','2027-01-01','2027-01-02','online',0,20,'draft'),
        ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','2027-02-01','2027-02-02','online',0,20,'draft');
    `);
    await db.query('insert into private.offering_trainers(offering_id,trainer_id,assigned_by,reason) values($1,$2,$3,$4)',
      ['20000000-0000-4000-8000-000000000001', userId(3), userId(6), 'Isolated fixture assignment']);
    await asUser(db, 3, { aal: 'aal2' });
    const assigned = async (n: number) => (await db.query<{ allowed: boolean }>('select private.is_assigned_trainer($1) as allowed',
      [`20000000-0000-4000-8000-${String(n).padStart(12, '0')}`])).rows[0].allowed;
    assert.equal(await assigned(1), true);
    assert.equal(await assigned(2), false);
    assert.equal((await db.query('select * from public.courses')).rows.length, 0); // M2 operational read path is not granted by M1.
    await asUser(db, 1, { aal: 'aal2' });
    await grant(db, 3, 'trainer', false);
    await asUser(db, 3, { aal: 'aal2' });
    assert.equal(await assigned(1), false);
  } finally { await db.close(); }
});
