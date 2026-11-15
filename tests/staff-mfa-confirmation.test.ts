import assert from 'node:assert/strict';
import test from 'node:test';
import { createDatabase, createUser, asUser, asAnon, context, userId, sessionId, factorId } from './helpers/database';

type Db = Awaited<ReturnType<typeof createDatabase>>;
const stamp = () => Math.floor(Date.now() / 1000);
const amr = (epoch: number) => [{ method: 'totp', timestamp: epoch }];
async function fixture() {
  const db = await createDatabase();
  await createUser(db, 1, { mfa: true });
  await createUser(db, 2, { mfa: true });
  // These preverified structural fixtures represent factors approved before rollout.
  await db.exec('insert into private.staff_mfa_trusted_factors(user_id,factor_id) select user_id,id from auth.mfa_factors;');
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Synthetic confirmation QA']);
  return db;
}
async function begin(db: Db, n = 1, session = sessionId(n), factor = factorId(n), originalEpoch: number | null = null) {
  await db.exec('reset role; set role service_role;');
  return (await db.query<{ ticket: string }>('select public.staff_mfa_begin($1,$2,$3,$4) as ticket', [userId(n), session, factor, originalEpoch])).rows[0].ticket;
}
async function finish(db: Db, ticket: string, code: string, epoch: number) {
  await db.exec('reset role; set role service_role;');
  return (await db.query<{ confirmed: boolean }>('select public.staff_mfa_finish($1,$2,$3) as confirmed', [ticket, code, epoch])).rows[0].confirmed;
}
async function confirm(db: Db, code = '012345', session = sessionId(1), epoch = stamp()) {
  assert.equal(await finish(db, await begin(db, 1, session), code, epoch), true);
  return epoch;
}
async function activate(db: Db) {
  await db.exec('reset role;');
  await db.query('select private.enable_staff_mfa_confirmation($1)', ['Synthetic broker rollout verified']);
}
const state = (code: string) => (e: unknown) => (e as { code?: string })?.code === code;

test('rollout preserves existing access until an independently confirmed administrator enables it', { skip: 'TOTP retired by owner decision 2026-11-15; confirmations no longer gate staff access (covered in access-control.test.ts)' }, async () => {
  const db = await fixture();
  try {
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await context(db)).staff_verified, true);
    await db.exec('reset role;');
    await assert.rejects(activate(db), state('23514'));
    const epoch = await confirm(db);
    await activate(db);
    await asUser(db, 1, { aal: 'aal2', amr: amr(epoch) });
    assert.equal((await context(db)).mfa_recent, true);
    await asUser(db, 2, { aal: 'aal2', amr: amr(epoch) });
    assert.equal((await context(db)).staff_verified, false);
  } finally { await db.close(); }
});

test('a used code cannot authorize an independent provider-AAL2 session; a different valid code can', { skip: 'TOTP retired by owner decision 2026-11-15; confirmations no longer gate staff access (covered in access-control.test.ts)' }, async () => {
  const db = await fixture();
  try {
    const epoch = await confirm(db);
    await activate(db);
    await db.query(`insert into auth.sessions(id,user_id,aal,factor_id) values($1,$2,'aal2',$3)`, [sessionId(11), userId(1), factorId(1)]);
    const ticket = await begin(db, 1, sessionId(11));
    await assert.rejects(finish(db, ticket, '012345', epoch), state('PT409'));
    await asUser(db, 1, { aal: 'aal2', session: sessionId(11), amr: amr(epoch) });
    assert.equal((await context(db)).staff_verified, false);
    await assert.rejects(db.query('select public.admin_search_accounts()'), state('42501'));
    // A rejected replay must not change the original session's confirmation.
    await asUser(db, 1, { aal: 'aal2', amr: amr(epoch) });
    assert.equal((await context(db)).mfa_recent, true);
    await db.exec('reset role; set role service_role;');
    await db.query('select public.staff_mfa_abort($1)', [ticket]);
    const newer = await confirm(db, '654321', sessionId(11));
    await asUser(db, 1, { aal: 'aal2', session: sessionId(11), amr: amr(newer) });
    assert.equal((await context(db)).mfa_recent, true);
  } finally { await db.close(); }
});

test('clients cannot manufacture confirmations, read code fingerprints or activate the policy', async () => {
  const db = await fixture();
  try {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec(`reset role; set role ${role};`);
      for (const table of ['staff_mfa_policy', 'staff_mfa_attempts', 'staff_mfa_used_codes', 'staff_mfa_confirmations', 'staff_mfa_trusted_factors']) {
        await assert.rejects(db.query(`select * from private.${table}`), state('42501'));
      }
      if (role === 'service_role') continue;
      await assert.rejects(db.query('select public.staff_mfa_begin($1,$2,$3)', [userId(1), sessionId(1), factorId(1)]), state('42501'));
      await assert.rejects(db.query('select public.staff_mfa_finish($1,$2,$3)', [sessionId(99), '012345', stamp()]), state('42501'));
      await assert.rejects(db.query('select private.enable_staff_mfa_confirmation($1)', ['Untrusted policy activation']), state('42501'));
    }
  } finally { await db.close(); }
});

test('an unconfirmed provider session cannot add a factor; a fresh trusted session can', async () => {
  const db = await fixture();
  try {
    const epoch = await confirm(db); await activate(db);
    await db.query(`insert into auth.sessions(id,user_id,aal,factor_id) values($1,$2,'aal2',$3)`, [sessionId(11), userId(1), factorId(1)]);
    await db.query(`insert into auth.mfa_factors(id,user_id,factor_type,status) values($1,$2,'totp','unverified')`, [factorId(11), userId(1)]);
    await assert.rejects(begin(db, 1, sessionId(11), factorId(11), epoch), state('PT403'));
    await assert.rejects(begin(db, 1, sessionId(1), factorId(11), epoch + 1), state('PT403'));
    const ticket = await begin(db, 1, sessionId(1), factorId(11), epoch);
    await db.exec('reset role;');
    await db.query(`update auth.mfa_factors set status='verified' where id=$1`, [factorId(11)]);
    await db.query(`update auth.sessions set factor_id=$1 where id=$2`, [factorId(11), sessionId(1)]);
    assert.equal(await finish(db, ticket, '654321', epoch), true);
    await asUser(db, 1, { aal: 'aal2', amr: amr(epoch) });
    assert.equal((await context(db)).staff_verified, true);
  } finally { await db.close(); }
});

test('deleting every provider factor preserves initialization history and requires operator recovery', async () => {
  const db = await fixture();
  try {
    await confirm(db); await activate(db);
    await db.query('delete from auth.sessions where user_id=$1', [userId(1)]);
    await db.query('delete from auth.mfa_factors where user_id=$1', [userId(1)]);
    await db.query(`insert into auth.sessions(id,user_id,aal) values($1,$2,'aal1')`, [sessionId(11), userId(1)]);
    await db.query(`insert into auth.mfa_factors(id,user_id,factor_type,status) values($1,$2,'totp','unverified')`, [factorId(11), userId(1)]);
    await assert.rejects(begin(db, 1, sessionId(11), factorId(11)), state('PT403'));
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec(`reset role; set role ${role};`);
      await assert.rejects(db.query('select private.approve_staff_mfa_recovery($1,$2,$3)', [userId(1), factorId(11), 'Unapproved recovery attempt']), state('42501'));
    }
    await db.exec('reset role;');
    await db.query('select private.approve_staff_mfa_recovery($1,$2,$3)', [userId(1), factorId(11), 'Verified synthetic identity and rotation']);
    const ticket = await begin(db, 1, sessionId(11), factorId(11));
    await db.exec('reset role;');
    await db.query(`update auth.mfa_factors set status='verified' where id=$1`, [factorId(11)]);
    await db.query(`update auth.sessions set aal='aal2',factor_id=$1 where id=$2`, [factorId(11), sessionId(11)]);
    assert.equal(await finish(db, ticket, '654321', stamp()), true);
  } finally { await db.close(); }
});

test('only an account with no factor history can initialize its first unverified factor', async () => {
  const db = await fixture();
  try {
    await createUser(db, 3);
    await db.query(`insert into auth.mfa_factors(id,user_id,factor_type,status) values($1,$2,'totp','unverified')`, [factorId(3), userId(3)]);
    const ticket = await begin(db, 3);
    await db.exec('reset role;');
    await db.query(`update auth.mfa_factors set status='verified' where id=$1`, [factorId(3)]);
    await db.query(`update auth.sessions set aal='aal2',factor_id=$1 where id=$2`, [factorId(3), sessionId(3)]);
    assert.equal(await finish(db, ticket, '012345', stamp()), true);
    await db.exec('reset role;');
    await createUser(db, 4, { mfa: true });
    await assert.rejects(begin(db, 4), state('PT403'), 'Direct provider verification cannot initialize platform trust');
  } finally { await db.close(); }
});

test('broker reservations reject foreign, revoked, disabled and password-only incomplete sessions', async () => {
  const db = await fixture();
  try {
    await assert.rejects(begin(db, 1, sessionId(2)), state('42501'));
    await assert.rejects(begin(db, 1, sessionId(1), factorId(2)), state('42501'));
    const ticket = await begin(db);
    await db.exec('reset role;');
    await db.query(`update auth.sessions set aal='aal1' where id=$1`, [sessionId(1)]);
    await assert.rejects(finish(db, ticket, '012345', stamp()), state('42501'));
    await db.exec('reset role;');
    await db.query(`update private.access_subjects set status='disabled' where user_id=$1`, [userId(1)]);
    await assert.rejects(begin(db), state('42501'));
    await db.exec('reset role;');
    await db.query(`update private.access_subjects set status='active' where user_id=$1`, [userId(1)]);
    await db.query(`insert into private.revoked_sessions(session_id,user_id,reason) values($1,$2,'Synthetic revocation')`, [sessionId(1), userId(1)]);
    await assert.rejects(begin(db), state('42501'));
  } finally { await db.close(); }
});

test('a refreshed token retains confirmation but direct re-verification cannot advance its trusted MFA time', { skip: 'TOTP retired by owner decision 2026-11-15; confirmations no longer gate staff access (covered in access-control.test.ts)' }, async () => {
  const db = await fixture();
  try {
    const epoch = await confirm(db);
    await activate(db);
    await asUser(db, 1, { aal: 'aal2', amr: amr(epoch) });
    assert.equal((await context(db)).mfa_recent, true);
    for (const value of [amr(epoch + 1), [], [{ method: 'password', timestamp: epoch }], { method: 'totp', timestamp: epoch }, [{ method: 'totp', timestamp: String(epoch) }]]) {
      await asUser(db, 1, { aal: 'aal2', amr: value });
      assert.equal((await context(db)).staff_verified, false);
    }
    await db.exec('reset role;');
    await db.query(`update private.staff_mfa_confirmations set confirmed_at=clock_timestamp()-interval '16 minutes' where session_id=$1`, [sessionId(1)]);
    await asUser(db, 1, { aal: 'aal2', amr: amr(epoch) });
    assert.equal((await context(db)).staff_verified, true);
    assert.equal((await context(db)).mfa_recent, false);
    await db.exec('reset role;');
    await db.query(`delete from auth.sessions where id=$1`, [sessionId(1)]);
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from private.staff_mfa_confirmations')).rows[0].count, 0);
  } finally { await db.close(); }
});

test('one user cannot start overlapping attempts or exceed eight attempts per fixed minute', async () => {
  const db = await fixture();
  try {
    for (let i = 0; i < 8; i++) {
      const ticket = await begin(db);
      await assert.rejects(begin(db), state('PT429'));
      await db.query('select public.staff_mfa_abort($1)', [ticket]);
    }
    await assert.rejects(begin(db), state('PT429'));
    assert.ok(await begin(db, 2), 'different users have independent budgets');
    await db.exec('reset role;');
    await db.query(`update private.staff_mfa_attempts set window_started_at=clock_timestamp()-interval '61 seconds' where user_id=$1`, [userId(1)]);
    assert.ok(await begin(db));
  } finally { await db.close(); }
});

test('stale or replaced tickets and malformed verification claims cannot confirm a session', async () => {
  const db = await fixture();
  try {
    const ticket = await begin(db);
    for (const [code, epoch] of [['not-a-code', stamp()], ['012345', stamp() - 31], ['012345', stamp() + 6]] as const) {
      await assert.rejects(finish(db, ticket, code, epoch), state('42501'));
    }
    await db.exec('reset role;');
    await db.query(`update private.staff_mfa_attempts set started_at=clock_timestamp()-interval '31 seconds' where attempt_id=$1`, [ticket]);
    const replacement = await begin(db);
    assert.notEqual(ticket, replacement);
    await assert.rejects(finish(db, ticket, '012345', stamp()), state('42501'));
    assert.equal(await finish(db, replacement, '012345', stamp()), true);
    await assert.rejects(finish(db, replacement, '654321', stamp()), state('42501'));
  } finally { await db.close(); }
});
