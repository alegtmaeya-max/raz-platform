// Native PostgreSQL QA on an ephemeral GitHub Actions service container.
// No app dependencies, remote URLs, .env files, provider Auth or real identities.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

if (process.env.GITHUB_ACTIONS !== 'true'
  || process.env.RAZ_QA_POSTGRES_DISPOSABLE !== 'raz_qa_service_only'
  || !/^[a-f0-9]{64}$/.test(process.env.RAZ_QA_PG_CONTAINER ?? '')
  || !/^[a-f0-9]{64}$/.test(process.env.RAZ_QA_RESTORE_CONTAINER ?? '')
  || process.env.RAZ_QA_RESTORE_CONTAINER === process.env.RAZ_QA_PG_CONTAINER) {
  throw new Error('This destructive fixture runner only accepts its disposable GitHub Actions PostgreSQL service. It has no remote-connection mode.');
}
const container = process.env.RAZ_QA_PG_CONTAINER;
const restoreContainer = process.env.RAZ_QA_RESTORE_CONTAINER;
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/SUPABASE|DATABASE|POSTGRES|^PG|TURNSTILE|PHONE_AUTH|PASSWORD|TOKEN|SECRET/i.test(key)));
const connections = [];
const evidence = { engine: '', migrations: [], cases: [], preflight: [], auditRateLimit: null, mfaConfirmation: null, diagnostics: [], restore: null };
const docker = (args, options = {}, target = container) => {
  assert.ok([container, restoreContainer].includes(target));
  return spawn('docker', ['exec', '-i', target, ...args], { env: cleanEnv, ...options });
};

async function command(args, target = container) {
  return new Promise((resolve, reject) => {
    const child = docker(args, { stdio: ['ignore', 'pipe', 'pipe'] }, target);
    let out = '', error = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Timed out: ${args[0]}`)); }, 60_000);
    child.stdout.on('data', data => { out += data; });
    child.stderr.on('data', data => { error += data; });
    child.on('error', reject);
    child.on('exit', code => { clearTimeout(timer); code === 0 ? resolve(out.trim()) : reject(new Error(`${args[0]} failed: ${error}`)); });
  });
}

class Connection {
  constructor(database = 'raz_qa', target = container) {
    assert.ok(['raz_qa', 'raz_qa_restored', 'postgres'].includes(database));
    this.child = docker(['psql', '-X', '-qAt', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', database,
      '-v', 'ON_ERROR_STOP=off', '-P', 'pager=off'], { stdio: ['pipe', 'pipe', 'pipe'] }, target);
    this.pending = null;
    this.buffer = '';
    this.error = '';
    this.child.stdout.on('data', chunk => {
      this.buffer += chunk;
      let end;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end).replace(/\r$/, '');
        this.buffer = this.buffer.slice(end + 1);
        if (!this.pending) continue;
        if (line.startsWith(this.pending.marker)) {
          const pending = this.pending;
          this.pending = null;
          clearTimeout(pending.timer);
          pending.resolve({ state: line.slice(pending.marker.length).trim(), output: pending.lines.join('\n'), error: this.error });
        } else this.pending.lines.push(line);
      }
    });
    this.child.stderr.on('data', chunk => { this.error += chunk; });
    this.child.on('error', error => this.abort(error));
    this.child.on('exit', code => this.abort(new Error(`psql exited (${code})`)));
    connections.push(this);
  }
  abort(error) {
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(error); this.pending = null; }
  }
  query(sql) {
    assert.equal(this.pending, null, 'Queries on one connection must be sequential');
    return new Promise((resolve, reject) => {
      const marker = `__raz_${randomUUID().replaceAll('-', '')}__`;
      this.error = '';
      const timer = setTimeout(() => { this.abort(new Error('SQL query timed out')); this.child.kill(); }, 20_000);
      this.pending = { marker, resolve, reject, timer, lines: [] };
      this.child.stdin.write(`${sql}\n\\echo ${marker} :SQLSTATE\n`);
    });
  }
  async ok(sql) {
    const result = await this.query(sql);
    assert.equal(result.state, '00000', `Unexpected SQL failure: ${result.error}`);
    return result.output.trim();
  }
  async json(sql) { return JSON.parse(await this.ok(sql)); }
  close() { if (!this.child.stdin.destroyed && !this.child.stdin.writableEnded) this.child.stdin.end('\\q\n'); }
}

const literal = value => `'${String(value).replaceAll("'", "''")}'`;
const userId = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sessionId = n => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const factorId = n => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const reason = literal('Isolated native PostgreSQL QA');
async function asUser(connection, n, overrides = {}) {
  await connection.ok('reset role;');
  const claims = { sub: userId(n), role: 'authenticated', aal: 'aal2', session_id: sessionId(n),
    amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }], ...overrides };
  await connection.ok(`select set_config('request.jwt.claims',${literal(JSON.stringify(claims))},false);`);
  await connection.ok('set role authenticated;');
}
const roleChange = (n, role, enabled) => `select public.admin_set_role(${literal(userId(n))},${literal(role)},${enabled},${reason});`;
const saveCategory = (name, id, version = 0) => `select public.training_save('category',${literal(JSON.stringify({
  ...(id ? { id } : {}), name, slug: 'native-race-category', description: '', active: true,
}))}::jsonb,${version});`;

async function waitForBlock(observer, waiting, blocking) {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const blocked = await observer.ok(`select ${blocking}=any(pg_blocking_pids(${waiting}));`);
    if (blocked === 't') return;
    await delay(50);
  }
  throw new Error(`The competing backend did not demonstrably wait on the first transaction (${waiting} / ${blocking})`);
}
async function race(name, first, second, observer, expectedState) {
  const pending = second();
  // Attach a rejection observer immediately; failures are asserted after cleanup.
  pending.catch(() => {});
  try {
    await waitForBlock(observer, first.waiterPid, first.holderPid);
    await first.connection.ok('commit;');
    const outcome = await pending;
    assert.equal(outcome.state, expectedState, `${name}: ${outcome.error}`);
    evidence.cases.push({ name, blocked_on_independent_backend: true, expected_sqlstate: expectedState, result: 'passed' });
    console.log(`PASS race: ${name} (${expectedState})`);
    return outcome;
  } finally {
    await first.connection.ok('rollback;');
  }
}

const observer = new Connection();
const a = new Connection();
const b = new Connection();
try {
  evidence.engine = await observer.ok('select version();');
  assert.match(evidence.engine, /^PostgreSQL 17\./);
  await observer.ok('\\set ON_ERROR_STOP on\nselect 1;');
  assert.equal(await observer.ok("select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema');"), '0', 'Fixture database must be empty');
  assert.equal(await observer.ok("select count(*) from pg_roles where rolname in ('anon','authenticated','service_role');"), '0', 'Fixture roles must not pre-exist');
  // Same structural Auth surface as tests/helpers/database.ts; no credentials,
  // signatures, provider endpoints, OTP delivery or real Auth are emulated here.
  await observer.ok(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create type auth.aal_level as enum ('aal1','aal2');
    create type auth.factor_type as enum ('totp','phone','webauthn');
    create type auth.factor_status as enum ('unverified','verified');
    create table auth.users (id uuid primary key,email varchar(255),email_confirmed_at timestamptz,
      deleted_at timestamptz,banned_until timestamptz,is_anonymous boolean default false,
      raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}',
      encrypted_password text,last_sign_in_at timestamptz,phone text);
    create table auth.mfa_factors (id uuid primary key,user_id uuid not null references auth.users(id),
      factor_type auth.factor_type not null,status auth.factor_status not null,
      created_at timestamptz not null default now(),updated_at timestamptz not null default now());
    create table auth.sessions (id uuid primary key,user_id uuid not null references auth.users(id),
      created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
      factor_id uuid references auth.mfa_factors(id) on delete set null,aal auth.aal_level,not_after timestamptz,refreshed_at timestamp);
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb); $$;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid; $$;
    grant usage on schema auth to anon,authenticated;
    grant execute on function auth.uid(),auth.jwt() to anon,authenticated;
    -- Structural stand-in for Supabase Storage (same shape as tests/helpers/database.ts): tables only.
    -- The real service, signing and size/type limits are exercised by the disposable Supabase stack.
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz default now());
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon,authenticated;
    grant select,insert on storage.objects to authenticated;
  `);
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const filename of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(filename, migrations), 'utf8');
    // psql ON_ERROR_STOP ensures an intermediate migration statement cannot be
    // hidden by a later successful statement or transaction rollback.
    await observer.ok('\\set ON_ERROR_STOP on\n' + sql);
    evidence.migrations.push({ filename, sha256: createHash('sha256').update(sql).digest('hex') });
  }
  // Package 13: every migration applied from zero on an empty native PostgreSQL. The result must hold
  // configuration only (roles, permissions, settings), never a demo course, account, enrollment or certificate.
  const seeded = await observer.json(`select coalesce(jsonb_object_agg(t, n), '{}') from (
    select n.nspname||'.'||c.relname as t, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::int as n
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','private')) x where n>0;`);
  assert.deepEqual(Object.keys(seeded).sort(), ['private.organization_settings', 'private.permission_catalog', 'private.registration_settings',
    'private.role_permissions', 'private.roles', 'private.staff_mfa_policy'], 'from-zero migrations leave configuration only');
  assert.equal(await observer.ok('select count(*) from auth.users;'), '0', 'from-zero migrations create no account');
  evidence.fromZero = { migrations: evidence.migrations.length, configurationTables: seeded };
  console.log(`PASS from zero: ${evidence.migrations.length} migrations, configuration only (${Object.keys(seeded).length} tables)`);
  for (let n = 1; n <= 4; n++) {
    await observer.ok(`insert into auth.users(id,email,email_confirmed_at) values(${literal(userId(n))},'fixture${n}@example.test',now());
      insert into auth.mfa_factors(id,user_id,factor_type,status) values(${literal(factorId(n))},${literal(userId(n))},'totp','verified');
      insert into auth.sessions(id,user_id,aal,factor_id) values(${literal(sessionId(n))},${literal(userId(n))},'aal2',${literal(factorId(n))});`);
  }
  await observer.ok(`select private.bootstrap_first_admin(${literal(userId(1))},${reason});`);
  await observer.ok('insert into private.staff_mfa_trusted_factors(user_id,factor_id) select user_id,id from auth.mfa_factors;');
  await asUser(a, 1);
  await a.ok(roleChange(2, 'system_admin', true));
  await a.ok(roleChange(3, 'training_admin', true));
  const aPid = Number(await a.ok('select pg_backend_pid();'));
  const bPid = Number(await b.ok('select pg_backend_pid();'));
  assert.notEqual(aPid, bPid);
  const first = { connection: a, holderPid: aPid, waiterPid: bPid };

  // MFA reservations do not queue behind another attempt for the same user.
  // A separate account remains independent; one code can create only one proof.
  await a.ok('reset role; set role service_role; begin;');
  await b.ok("reset role; set role service_role; set statement_timeout='1s';");
  const beginMfa = n => `select public.staff_mfa_begin(${literal(userId(n))},${literal(sessionId(n))},${literal(factorId(n))});`;
  const ticket = await a.ok(beginMfa(2));
  try {
    assert.equal((await b.query(beginMfa(2))).state, 'PT429');
    const independentTicket = await b.ok(beginMfa(3));
    await b.ok(`select public.staff_mfa_abort(${literal(independentTicket)});`);
    await a.ok('commit;');
    assert.equal((await b.query(beginMfa(2))).state, 'PT429');
    const epoch = Math.floor(Date.now() / 1000);
    const finishMfa = value => `select public.staff_mfa_finish(${literal(value)},'012345',${epoch});`;
    await a.ok('begin;');
    assert.equal(await a.ok(finishMfa(ticket)), 't');
    assert.equal((await b.query(finishMfa(ticket))).state, '42501');
    await a.ok('commit;');
    const reused = await b.ok(beginMfa(2));
    assert.equal((await b.query(finishMfa(reused))).state, 'PT409');
    await b.ok(`select public.staff_mfa_abort(${literal(reused)});`);
    assert.equal(await observer.ok('select count(*) from private.staff_mfa_used_codes;'), '1');
    assert.equal(await observer.ok('select count(*) from private.staff_mfa_confirmations;'), '1');
    evidence.mfaConfirmation = { independent_backends: true, same_user_contention: 'PT429',
      different_user: 'allowed', concurrent_confirmation: '42501', reused_code: 'PT409', result: 'passed' };
    console.log('PASS MFA: independent backends, per-user contention and atomic replay rejection');
  } finally { await a.ok('rollback; reset role;'); await b.ok('reset role; set statement_timeout=0;'); }

  // Audit reads share one quota per actor across independent backends. They
  // reject contention immediately; another administrator can still read.
  await asUser(a, 1); await asUser(b, 1);
  await b.ok("set lock_timeout = '300ms';");
  await a.ok('begin; select count(*) from public.admin_list_audit();');
  try {
    assert.equal((await b.query('select count(*) from public.admin_list_audit();')).state, 'PT429');
    await asUser(b, 2);
    await b.ok('select count(*) from public.admin_list_audit();');
    assert.equal(await observer.ok("select count(*) from private.audit_events where action='audit.read';"), '1');
    await a.ok('commit;');
  } finally { await a.ok('rollback;'); }
  await asUser(b, 1);
  for (let i = 0; i < 28; i++) await b.ok('select count(*) from public.admin_list_audit();');
  await a.ok('begin; select count(*) from public.admin_list_audit();');
  try {
    // The thirtieth event is still uncommitted. Another request cannot also
    // spend the last slot using a snapshot that only sees twenty-nine.
    assert.equal((await b.query('select count(*) from private.admin_list_audit();')).state, 'PT429');
    await a.ok('commit;');
  } finally { await a.ok('rollback;'); }
  assert.equal((await b.query('select count(*) from public.admin_list_audit();')).state, 'PT429');
  assert.equal(await observer.ok(`select count(*) from private.audit_events where action='audit.read' and actor_id=${literal(userId(1))};`), '30');
  await b.ok('select count(*) from public.admin_list_accounts();');
  await b.ok('reset lock_timeout;');
  evidence.auditRateLimit = { result: 'passed', limit: 30, seconds: 60,
    same_actor_concurrency: 'PT429 without waiting', last_slot_atomic: true,
    other_actor_read: 'passed', ordinary_admin_read: 'passed', committed_actor_reads: 30 };
  console.log('PASS audit rate limit: independent backends, atomic last slot, actor isolation and no denial-side audit growth.');

  // The holder retains the exact application lock until the request completes.
  // A regression waits and returns 55P03, instead of the expected access denial
  // or harmless no-op. This verifies ordering without a wall-clock assertion.
  async function beforeLock(name, n, overrides, sql, expectedState) {
    await asUser(b, n, overrides);
    await b.ok("set lock_timeout = '300ms';");
    await a.ok('begin; select pg_advisory_xact_lock(741923,1);');
    try {
      const result = await b.query(sql);
      assert.equal(result.state, expectedState, `${name}: ${result.error}`);
      assert.equal(await observer.ok(`select count(*) from pg_locks where pid=${aPid}
        and locktype='advisory' and classid=741923 and objid=1 and objsubid=2 and granted;`), '1');
      evidence.preflight.push({ name, holder_retained_lock: true, expected_sqlstate: expectedState, result: 'passed' });
      console.log(`PASS preflight: ${name} (${expectedState})`);
    } finally {
      await a.ok('rollback;');
      await b.ok('reset lock_timeout;');
    }
  }
  const auditBeforePreflight = await observer.ok('select count(*) from private.audit_events;');
  for (const [name, n, overrides, sql, state] of [
    ['admin wrong role', 3, {}, roleChange(3, 'support', true), '42501'],
    // 'admin AAL1', 'admin stale MFA' and 'training AAL1' were removed: since 2026-11-15
    // staff sign in with email and password only, so those sessions are authorized.
    ['training wrong role', 4, {}, saveCategory('Unauthorized category'), '42501'],
    ['logout missing session', 3, { session_id: null }, 'select public.revoke_current_session();', '42501'],
    ['logout foreign session', 3, { session_id: sessionId(1) }, 'select public.revoke_current_session();', '00000'],
    ['logout deleted session', 3, { session_id: sessionId(99) }, 'select public.revoke_current_session();', '00000'],
  ]) await beforeLock(name, n, overrides, sql, state);
  assert.equal(await observer.ok('select count(*) from private.audit_events;'), auditBeforePreflight);
  assert.equal(await observer.ok('select count(*) from private.revoked_sessions;'), '0');
  assert.equal(await observer.ok("select count(*) from private.staff_role_grants where role_name='support';"), '0');

  // 1. Revocation commits before the waiting writer acquires the shared lock.
  await asUser(a, 1); await asUser(b, 3);
  await a.ok('begin;'); await a.ok(roleChange(3, 'training_admin', false));
  await b.ok('begin;');
  await race('role revocation blocks and then rejects waiting training write', first, () => b.query(saveCategory('Must not exist')), observer, '42501');
  await b.ok('rollback;');
  assert.equal(await observer.ok("select count(*) from private.training_categories;"), '0');
  await a.ok(roleChange(3, 'training_admin', true));

  // 2. In the reverse order a previously authorized write completes, then
  // revocation commits and prevents every subsequent write by that subject.
  await asUser(a, 3); await asUser(b, 1);
  await a.ok('begin;');
  const category = await a.json(saveCategory('First committed category'));
  await b.ok('begin;');
  await race('authorized write completes before waiting revocation', first, () => b.query(roleChange(3, 'training_admin', false)), observer, '00000');
  await b.ok('commit;');
  assert.equal((await a.query(saveCategory('Rejected later', category.id, category.version))).state, '42501');
  await b.ok(roleChange(3, 'training_admin', true));

  // 3. Concurrent editors submit the same version; exactly one update survives.
  await asUser(a, 3); await asUser(b, 3);
  const auditBefore = Number(await observer.ok("select count(*) from private.audit_events where action='training.category.update';"));
  await a.ok('begin;'); await a.ok(saveCategory('Winning edit', category.id, category.version));
  await b.ok('begin;');
  await race('same-version concurrent edits preserve the first update', first, () => b.query(saveCategory('Lost update forbidden', category.id, category.version)), observer, '40001');
  await b.ok('rollback;');
  assert.equal(await observer.ok(`select name from private.training_categories where id=${literal(category.id)};`), 'Winning edit');
  assert.equal(Number(await observer.ok("select count(*) from private.audit_events where action='training.category.update';")), auditBefore + 1);

  // 4–5. Two administrators cannot concurrently leave the system without an administrator.
  // Role mode: an administrator cannot remove their own role, so each removes the other. The
  // second request waits on the first, finds its own administrator role gone, and is denied.
  // Account mode: each disables themselves; the last eligible administrator survives (23514).
  for (const mode of ['role', 'account']) {
    await asUser(a, 1); await asUser(b, 2);
    const mutation = n => mode === 'role' ? roleChange(n, 'system_admin', false)
      : `select public.admin_set_account_status(${literal(userId(n))},false,${reason});`;
    const [heldTarget, waitingTarget, expected] = mode === 'role' ? [2, 1, '42501'] : [1, 2, '23514'];
    await a.ok('begin;'); await a.ok(mutation(heldTarget)); await b.ok('begin;');
    await race(`last eligible administrator survives concurrent ${mode} removal`, first, () => b.query(mutation(waitingTarget)), observer, expected);
    await b.ok('rollback;');
    assert.equal(await observer.ok('select count(*) from private.eligible_system_administrators();'), '1');
    if (mode === 'role') await a.ok(roleChange(2, 'system_admin', true));
    else await b.ok(`select public.admin_set_account_status(${literal(userId(1))},true,${reason});`);
  }

  // 6. A waiting writer with an existing session is rejected after revocation.
  await asUser(a, 2); await asUser(b, 3);
  await a.ok('begin;'); await a.ok(`select public.admin_revoke_sessions(${literal(userId(3))},${reason});`);
  await b.ok('begin;');
  await race('session revocation rejects a waiting training write', first, () => b.query(saveCategory('Revoked session edit', category.id, 2)), observer, '42501');
  await b.ok('rollback;');
  assert.equal(await observer.ok(`select name from private.training_categories where id=${literal(category.id)};`), 'Winning edit');

  const revocationAuditCount = await observer.ok('select count(*) from private.audit_events;');
  await beforeLock('training revoked session', 3, {}, saveCategory('Revoked write'), '42501');
  await beforeLock('logout already revoked session', 3, {}, 'select public.revoke_current_session();', '00000');
  assert.equal(await observer.ok('select count(*) from private.audit_events;'), revocationAuditCount);

  // 7. Repeated sign-out still serializes the first real revocation and records
  // it only once. A disabled AAL1 subject can revoke a subsequently issued session.
  await asUser(a, 2);
  await a.ok(`select public.admin_set_account_status(${literal(userId(3))},false,${reason});`);
  await observer.ok(`insert into auth.sessions(id,user_id,aal) values(${literal(sessionId(33))},${literal(userId(3))},'aal1');`);
  await asUser(a, 3, { aal: 'aal1', session_id: sessionId(33) });
  await asUser(b, 3, { aal: 'aal1', session_id: sessionId(33) });
  const signoutsBefore = Number(await observer.ok("select count(*) from private.audit_events where action='sessions.revoke_current';"));
  await a.ok('begin; select public.revoke_current_session();');
  await b.ok('begin;');
  await race('disabled AAL1 concurrent sign-out records exactly one revocation', first,
    () => b.query('select public.revoke_current_session();'), observer, '00000');
  await b.ok('commit;');
  assert.equal(await observer.ok(`select count(*) from private.revoked_sessions where session_id=${literal(sessionId(33))};`), '1');
  assert.equal(Number(await observer.ok("select count(*) from private.audit_events where action='sessions.revoke_current';")), signoutsBefore + 1);
  await beforeLock('disabled AAL1 repeated sign-out', 3, { aal: 'aal1', session_id: sessionId(33) },
    'select public.revoke_current_session();', '00000');
  await asUser(a, 2);
  await a.ok(`select public.admin_set_account_status(${literal(userId(3))},true,${reason});`);

  // 8. The admin precheck cannot replace the post-wait authority check either.
  // Case 5 revoked administrator 1's original session. Re-enabling the account
  // intentionally does not revive it; model a new verified sign-in for this race.
  await observer.ok(`insert into auth.sessions(id,user_id,aal,factor_id)
    values(${literal(sessionId(11))},${literal(userId(1))},'aal2',${literal(factorId(1))});`);
  await asUser(a, 2); await asUser(b, 1, { session_id: sessionId(11) });
  assert.equal((await b.json('select public.access_context();')).mfa_recent, true);
  await a.ok('begin;'); await a.ok(roleChange(1, 'system_admin', false));
  await b.ok('begin;');
  await race('admin role revocation rejects a waiting role grant', first,
    () => b.query(roleChange(3, 'support', true)), observer, '42501');
  await b.ok('rollback;');
  assert.equal(await observer.ok("select count(*) from private.staff_role_grants where role_name='support';"), '0');
  await a.ok(roleChange(1, 'system_admin', true));

  // Package 13: launch-scale gate. scripts/sql/scale-seed.sql (50 courses, 150 offerings, 1800 sessions, 3000 enrollments,
  // 20000 attendance records) in this fresh service only; every heavy read must stay under 300 ms (p95 of 20 EXPLAIN ANALYZE runs).
  await observer.ok('\\set ON_ERROR_STOP on\n' + await readFile(new URL('./sql/scale-seed.sql', import.meta.url), 'utf8'));
  const learner = '00000000-0000-4000-9000-000000000010';
  await observer.ok(`insert into auth.sessions(id,user_id,aal) values('30000000-0000-4000-9000-000000000010',${literal(learner)},'aal1');`);
  const LIMIT_MS = 300;
  const slow = [];
  for (const [who, name, sql] of [
    ['admin', 'trainers_report', "select public.trainers_report((now()-interval '90 days')::date, now()::date, null, false)"],
    ['admin', 'learners_report', "select public.learners_report('', null, null, '', null, null, 25)"],
    ['admin', 'offering_report', "select public.offering_report('20000000-0000-4000-9000-000000000050')"],
    ['admin', 'course_report', "select public.course_report('10000000-0000-4000-9000-000000000010')"],
    ['admin', 'enrollment_dashboard', "select public.enrollment_dashboard('', '', null, null, null, null, '', 25)"],
    ['admin', 'workspace_metrics', 'select public.workspace_metrics()'],
    ['admin', 'training_workspace', 'select public.training_workspace()'],
    ['admin', 'account_search', "select public.admin_search_accounts('scale',1,25)"],
    ['learner', 'learner_dashboard', 'select public.learner_dashboard()'],
    ['anon', 'training_catalog_page', 'select public.training_catalog_page()'],
    ['anon', 'training_public_course', "select public.training_public_course('scale-course-10')"],
  ]) {
    // Administrator 1's original session was revoked in case 5; use its later verified sign-in (case 8).
    if (who === 'admin') await asUser(a, 1, { session_id: sessionId(11) });
    if (who === 'learner') await asUser(a, 0, { sub: learner, session_id: '30000000-0000-4000-9000-000000000010', aal: 'aal1', amr: [] });
    if (who === 'anon') { await a.ok('reset role;'); await a.ok(`select set_config('request.jwt.claims','{"role":"anon"}',false);`); await a.ok('set role anon;'); }
    await a.ok(`${sql};`); // Warm once; do not report a cold-start measurement.
    const samples = [];
    for (let i = 0; i < 20; i++) {
      const plan = await a.json(`explain (analyze,buffers,format json) ${sql};`);
      samples.push(plan[0]['Execution Time']);
    }
    samples.sort((x, y) => x - y);
    const bytes = Number(await a.ok(`select octet_length(result::text) from (${sql}) q(result);`));
    evidence.diagnostics.push({ name, samples: 20, p50_ms: samples[9], p95_ms: samples[18], max_ms: samples[19], response_bytes: bytes,
      scope: 'server execution; scale-seed.sql: 1520 accounts / 50 courses / 150 offerings / 1800 sessions / 3000 enrollments / 20000 attendance' });
    console.log(`${samples[18] > LIMIT_MS ? 'FAIL' : 'PASS'} scale ${name}: p50 ${samples[9].toFixed(1)} ms, p95 ${samples[18].toFixed(1)} ms`);
    if (samples[18] > LIMIT_MS) slow.push(`${name} p95 ${samples[18].toFixed(1)} ms`);
  }
  await a.ok('reset role;');
  assert.deepEqual(slow, [], `functions over ${LIMIT_MS} ms at launch scale`);

  // Native logical dump and restore into a second empty database, never in place.
  async function snapshot(connection) {
    await connection.ok('reset role;');
    const tables = await connection.json("select json_agg(format('%I.%I',schemaname,tablename) order by schemaname,tablename) from pg_tables where schemaname in ('auth','public','private');");
    const data = {};
    for (const table of tables) data[table] = await connection.json(`select json_build_object('rows',count(*),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\\n' order by to_jsonb(t)::text),''))) from ${table} t;`);
    const structure = await connection.json(`select json_build_object(
      'tables',(select json_agg(json_build_array(n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity,
          (select json_agg(acl::text order by acl::text) from unnest(coalesce(c.relacl,acldefault('r',c.relowner))) acl)) order by n.nspname,c.relname)
        from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('auth','public','private') and c.relkind='r'),
      'functions',(select json_agg(json_build_array(pg_get_functiondef(p.oid),
          (select json_agg(acl::text order by acl::text) from unnest(coalesce(p.proacl,acldefault('f',p.proowner))) acl))
          order by n.nspname,p.proname,pg_get_function_identity_arguments(p.oid))
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('auth','public','private')),
      'policies',(select json_agg(to_jsonb(p) order by p.schemaname,p.tablename,p.policyname) from pg_policies p where p.schemaname in ('auth','public','private')),
      'indexes',(select json_agg(json_build_array(schemaname,tablename,indexname,indexdef) order by schemaname,tablename,indexname)
        from pg_indexes where schemaname in ('auth','public','private')),
      'constraints',(select json_agg(json_build_array(n.nspname,c.relname,k.conname,pg_get_constraintdef(k.oid)) order by n.nspname,c.relname,k.conname)
        from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('auth','public','private')),
      'triggers',(select json_agg(pg_get_triggerdef(t.oid) order by n.nspname,c.relname,t.tgname)
        from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('auth','public','private')));`);
    return { data, structure };
  }
  const before = await snapshot(observer);
  const restoreStarted = performance.now();
  const cleanRestore = new Connection('postgres', restoreContainer);
  assert.equal(await cleanRestore.ok("select count(*) from pg_roles where rolname in ('anon','authenticated','service_role');"), '0', 'Restore cluster must be fresh');
  await cleanRestore.ok('create role anon; create role authenticated; create role service_role bypassrls;');
  await command(['createdb', '-h', '/var/run/postgresql', '-U', 'postgres', 'raz_qa_restored'], restoreContainer);
  // Stream a real logical backup into a second, independently initialized
  // PostgreSQL container. No shared data directory or source-cluster roles.
  await new Promise((resolve, reject) => {
    const source = docker(['pg_dump', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', 'raz_qa', '--format=custom'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const target = docker(['pg_restore', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', 'raz_qa_restored', '--exit-on-error'], { stdio: ['pipe', 'ignore', 'pipe'] }, restoreContainer);
    let remaining = 2, failed = false;
    const fail = () => { if (failed) return; failed = true; clearTimeout(timer); source.kill(); target.kill(); reject(new Error('Independent fixture backup/restore failed')); };
    const timer = setTimeout(fail, 60000);
    for (const child of [source, target]) {
      child.on('error', fail);
      child.stderr.resume();
      child.on('exit', code => { if (code !== 0) fail(); else if (--remaining === 0 && !failed) { clearTimeout(timer); resolve(); } });
    }
    source.stdout.on('error', fail); target.stdin.on('error', fail);
    source.stdout.pipe(target.stdin);
  });
  const restored = new Connection('raz_qa_restored', restoreContainer);
  const after = await snapshot(restored);
  // Compare effective ACLs: PostgreSQL can store default owner privileges as
  // NULL after a dump/restore, which is equivalent to an explicit default ACL.
  // Per-section digests keep failure logs readable without dumping SQL or rows.
  assert.deepEqual(Object.keys(after.data), Object.keys(before.data), 'Restored table set differs');
  for (const table of Object.keys(before.data)) assert.deepEqual(after.data[table], before.data[table], `Restored table differs: ${table}`);
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  for (const section of Object.keys(before.structure)) {
    assert.equal(digest(after.structure[section]), digest(before.structure[section]), `Restored schema differs: ${section}`);
  }
  await asUser(restored, 2);
  const page = await restored.json("select public.admin_search_accounts('scale',1,25);");
  assert.equal(page.total, 1520); assert.equal(page.accounts.length, 25); // scale-seed.sql accounts
  await asUser(restored, 3);
  assert.equal((await restored.query(saveCategory('Restored revoked session', category.id, 2))).state, '42501');
  await restored.ok('reset role; set role anon;');
  assert.equal((await restored.query('select public.training_workspace();')).state, '42501');
  // Package 13: the legacy unbounded catalog is dropped; a restore must not bring it back.
  assert.equal((await restored.query('select public.training_catalog();')).state, '42883');
  const visibleCourses = new Set();
  let catalogCursor = null;
  do {
    const args = catalogCursor ? `'', '', ${literal(catalogCursor.at)}, ${literal(catalogCursor.id)}` : '';
    const catalogPage = await restored.json(`select public.training_catalog_page(${args});`);
    assert.ok(catalogPage.courses.length <= 12, 'Restored catalog page must stay bounded');
    for (const course of catalogPage.courses) {
      assert.ok(!visibleCourses.has(course.id), 'Restored catalog pagination must not repeat courses');
      visibleCourses.add(course.id);
    }
    catalogCursor = catalogPage.next_cursor;
    assert.equal(catalogPage.has_more, catalogCursor !== null);
  } while (catalogCursor);
  assert.equal(visibleCourses.size, 50, 'Restored catalog pagination must retain every published course (scale-seed.sql: 50)');
  const publicCourse = await restored.json("select public.training_public_course('scale-course-1');");
  assert.equal(publicCourse.course.slug, 'scale-course-1');
  // scale-seed.sql: three offerings per course, one still open for registration, 12 sessions each.
  assert.equal(publicCourse.offerings.length, 1);
  assert.equal(publicCourse.sessions.length, 12);
  evidence.restore = { result: 'passed', independent_container: true, elapsed_ms: Math.round(performance.now() - restoreStarted), identical_tables: Object.keys(before.data).length,
    identical_schema_guards: true, protected_rpc_after_restore: 'passed',
    scope: 'logical database restore into an independent PostgreSQL cluster, structural Auth fixtures only; provider Auth, storage objects, deployment and provider configuration excluded' };
  console.log(JSON.stringify(evidence, null, 2));
  assert.equal(evidence.cases.length, 8);
  assert.equal(evidence.preflight.length, 8); // 3 TOTP-only denials retired 2026-11-15
  assert.equal(evidence.auditRateLimit?.result, 'passed');
  console.log('PASS: 8 independent-backend races, 8 lock preflight cases, synthetic SQL diagnostics and isolated logical restore.');
} finally {
  for (const connection of connections) connection.close();
}
