// Real, disposable GoTrue + PostgREST integration, including local browser QA.
// Never targets a cloud project or deployment.
// Never log SDK payloads: even failure objects may contain fixture credentials.
// References: https://supabase.com/docs/guides/local-development/cli/getting-started
// https://supabase.com/docs/reference/javascript/auth-mfa-challengeandverify
// https://supabase.com/docs/reference/javascript/auth-admin-deletefactor
// https://supabase.com/docs/guides/auth/sessions
import { createClient } from '@supabase/supabase-js';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, relative } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { checkHttpLoad } from './check-http-load.mjs';

const run = promisify(execFile);
let activeCase = 'local-environment-guard';
let passed = 0;
class SafeFailure extends Error {}
function check(value, label) { if (!value) throw new SafeFailure(label); }
function success(result, label) {
  if (result.error) {
    const code = /^[a-zA-Z0-9_]+$/.test(result.error.code ?? '') ? result.error.code : 'provider-error';
    const status = Number.isInteger(result.error.status) ? result.error.status : 0;
    throw new SafeFailure(`${label}:${code}:http-${status}`);
  }
  return result.data;
}
// Owner decision 2026-11-15: staff sign in with email and password only. These cases
// characterized the retired TOTP gate (every one asserts that a valid password session
// is denied), so they are skipped rather than deleted. The Edge broker (staff-mfa-verify) was
// removed on 2026-11-28; the retired bodies below stay only as history and never run.
const RETIRED_MFA_CASES = new Set([
  'aal1-invalid-totp-and-consumed-challenge-replay-are-rejected',
  'fresh-challenge-totp-reuse-provider-behavior-is-characterized',
  'provider-aal2-cannot-register-or-reset-a-platform-trusted-factor',
  'concurrent-broker-replay-grants-at-most-one-independent-session',
  'factor-deletion-denies-retained-session-with-another-factor-present',
  'expired-mfa-challenge-rejects-current-code-and-fresh-challenge-recovers',
  'deleting-last-factor-keeps-password-only-staff-access',
  'operator-recovery-rotates-password-and-requires-a-new-confirmed-factor',
]);
let skipped = 0;
async function caseOf(name, execute) {
  if (RETIRED_MFA_CASES.has(name)) { skipped++; console.log(`SKIP ${name} (TOTP retired 2026-11-15)`); return; }
  activeCase = name;
  await execute();
  passed++;
  console.log(`PASS ${name}`);
}
function payload(token) {
  check(typeof token === 'string' && token.split('.').length === 3, 'jwt-format');
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}
function decodeBase32(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let buffer = 0, bits = 0;
  const bytes = [];
  for (const character of secret.toUpperCase().replace(/=+$/, '')) {
    const value = alphabet.indexOf(character);
    check(value >= 0, 'totp-secret-format');
    buffer = (buffer << 5) | value; bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((buffer >> bits) & 255); }
  }
  return Buffer.from(bytes);
}
function totp(secret, counter = Math.floor(Date.now() / 30000), digits = 6) {
  const value = Buffer.alloc(8);
  value.writeBigUInt64BE(BigInt(counter));
  const hash = createHmac('sha1', decodeBase32(secret)).update(value).digest();
  const offset = hash[hash.length - 1] & 15;
  const binary = hash.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % (10 ** digits)).padStart(digits, '0');
}
// Published RFC 6238 vector proves the fixture generator independently of Auth.
check(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1, 8) === '94287082', 'totp-rfc6238-vector');

async function main() {
  check(process.env.GITHUB_ACTIONS === 'true', 'github-disposable-runner-required');
  const scope = process.env.RAZ_AUTH_QA_SCOPE ?? 'security';
  check(['security', 'browser'].includes(scope), 'known-disposable-qa-scope-required');
  const runner = await realpath(process.env.RUNNER_TEMP ?? '');
  const directory = await realpath(process.env.RAZ_AUTH_QA_WORKDIR ?? '');
  check(relative(runner, directory) === 'raz-auth-qa', 'disposable-directory-required');
  const statusPath = await realpath(process.env.RAZ_AUTH_QA_STATUS_FILE ?? '');
  check(statusPath === join(directory, 'status.json'), 'local-status-file-required');
  check(((await stat(statusPath)).mode & 0o077) === 0, 'private-status-file-required');
  const configuration = await readFile(join(directory, 'supabase/config.toml'), 'utf8');
  check(configuration.includes('project_id = "raz-auth-qa"'), 'disposable-project-required');
  const status = JSON.parse(await readFile(statusPath, 'utf8'));
  const api = new URL(status.API_URL);
  const database = new URL(status.DB_URL);
  check(api.origin === 'http://127.0.0.1:54321' || api.origin === 'http://localhost:54321', 'loopback-api-required');
  check(['127.0.0.1', 'localhost'].includes(database.hostname)
    && database.port === '54322' && database.pathname === '/postgres'
    && database.username === 'postgres', 'loopback-postgres-required');
  const publicKey = status.PUBLISHABLE_KEY || status.ANON_KEY;
  const secretKey = status.SECRET_KEY || status.SERVICE_ROLE_KEY;
  check(publicKey && secretKey, 'local-generated-keys-required');
  const origin = api.origin;
  async function localFetch(input, init) {
    const target = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    check(target.origin === origin, 'nonlocal-request-blocked');
    return fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) });
  }
  const client = (key = publicKey) => createClient(origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: localFetch },
  });
  const operator = client(secretKey);
  async function sql(statement) {
    try {
      const result = await run('psql', ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', statement], {
        timeout: 15000, maxBuffer: 1024 * 1024,
        env: { PATH: process.env.PATH, PGHOST: database.hostname, PGPORT: database.port,
          PGDATABASE: 'postgres', PGUSER: 'postgres', PGPASSWORD: decodeURIComponent(database.password), PGSSLMODE: 'disable' },
      });
      return result.stdout.trim();
    } catch { throw new SafeFailure('local-postgres-operation-failed'); }
  }
  const literalUuid = value => {
    check(/^[0-9a-f-]{36}$/.test(value), 'fixture-uuid-required');
    return `'${value}'::uuid`;
  };
  async function request(path, token, body, method = 'POST', prefer) {
    const response = await localFetch(`${origin}${path}`, {
      method, headers: { apikey: publicKey, ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      ...(method !== 'GET' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch { throw new SafeFailure('api-json-required'); }
    return { status: response.status, data };
  }
  const rpc = (token, name, values = {}) => request(`/rest/v1/rpc/${name}`, token, values);
  const expectDenied = result => check([401, 403].includes(result.status), 'expected-authorization-denial');
  function expectOk(result) { check(result.status >= 200 && result.status < 300, `unexpected-http-${result.status}`); return result.data; }
  async function token(person) {
    const session = success(await person.client.auth.getSession(), 'fixture-session').session;
    check(session, 'fixture-session-required');
    if (payload(session.access_token).exp <= Date.now() / 1000 + 15) {
      return success(await person.client.auth.refreshSession(), 'fixture-refresh').session.access_token;
    }
    return session.access_token;
  }
  async function makePerson(name) {
    const password = `Q!a9-${randomBytes(20).toString('base64url')}`;
    const email = `${name}@example.test`;
    const user = success(await operator.auth.admin.createUser({ email, password, email_confirm: true }), 'fixture-user-create').user;
    check(user?.id, 'fixture-user-required');
    const person = { id: user.id, email, password, client: client() };
    await fixtureSignIn(person, 'fixture-sign-in');
    return person;
  }
  async function fixtureSignIn(person, label) {
    // Only initial synthetic setup retries transient transport/5xx failures.
    // Incorrect credentials and all lifecycle/negative probes remain fail-fast.
    let result;
    for (let attempt = 0; attempt < 5; attempt++) {
      result = await person.client.auth.signInWithPassword({ email: person.email, password: person.password });
      if (!result.error) return result.data;
      const transient = [500, 502, 503, 504].includes(result.error.status)
        || result.error.name === 'AuthRetryableFetchError';
      if (!transient || attempt === 4) return success(result, label);
      await pause(1000);
    }
  }
  async function enroll(person, name = 'Synthetic CI factor') {
    const data = success(await person.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: name }), 'fixture-factor-enroll');
    check(data.type === 'totp' && data.totp?.secret, 'fixture-totp-required');
    return { id: data.id, secret: data.totp.secret, lastCounter: -1 };
  }
  const broker = (accessToken, factorId, code) => request('/functions/v1/staff-mfa-verify', accessToken, { factorId, code });
  async function verify(person, factor, checkConsumedChallenge = false) {
    if (checkConsumedChallenge) {
      const before = await token(person);
      // First enrollment must be broker-confirmed before testing direct Auth.
      await verify(person, factor);
      const code = totp(factor.secret, factor.lastCounter);
      const challenge = success(await person.client.auth.mfa.challenge({ factorId: factor.id }), 'fixture-consumed-challenge');
      success(await person.client.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code }), 'fixture-provider-only-verify');
      const replay = await request(`/auth/v1/factors/${factor.id}/verify`, before, { challenge_id: challenge.id, code });
      check(replay.status === 422 && (replay.data?.error_code ?? replay.data?.code) === 'mfa_ip_address_mismatch', 'consumed-challenge-replay-must-fail');
      check(!replay.data?.access_token, 'consumed-challenge-must-not-issue-token');
      // Direct Auth must not be used to refresh the application's confirmation.
      return verify(person, factor);
    }
    let counter = Math.floor(Date.now() / 30000);
    if (counter <= factor.lastCounter) {
      const delay = (factor.lastCounter + 1) * 30000 - Date.now() + 100;
      check(delay >= 0 && delay <= 31000, 'bounded-totp-step-wait');
      await pause(delay);
      counter = Math.floor(Date.now() / 30000);
    }
    const data = expectOk(await broker(await token(person), factor.id, totp(factor.secret, counter)));
    factor.lastCounter = counter;
    check(data.access_token && data.refresh_token && payload(data.access_token).aal === 'aal2', 'broker-aal2-required');
    success(await person.client.auth.setSession(data), 'broker-session-install');
    return data;
  }
  const reason = 'Disposable local Auth integration fixture';
  async function grant(admin, person, role, enabled = true) {
    return expectOk(await rpc(await token(admin), 'admin_set_role', { target_user_id: person.id, role_name: role, enabled, reason }));
  }
  const people = {};
  async function freshBrowserSessions(names = ['admin', 'training', 'trainer', 'unassigned', 'lifecycle', 'learner', 'support']) {
    const fresh = {};
    for (const name of names) {
      const person = { ...people[name], client: client() };
      await fixtureSignIn(person, 'browser-fixture-signin');
      fresh[name] = success(await person.client.auth.getSession(), 'browser-fixture-session').session;
    }
    return fresh;
  }
  const providerLimitations = [];
  let expiryToken;
  let expiringMfaChallenge;
  await caseOf('fresh-local-stack-and-provider-created-fixtures', async () => {
    check(await sql('select count(*) from auth.users') === '0', 'empty-auth-fixture-required');
    for (const name of ['admin', 'training', 'trainer', 'unassigned', 'learner', 'lifecycle']) people[name] = await makePerson(name);
    expiryToken = await token(people.lifecycle);
    check(payload(expiryToken).exp - payload(expiryToken).iat === 60, 'fixture-jwt-lifetime-required');
    await sql(`select private.bootstrap_first_admin(${literalUuid(people.admin.id)},'Disposable local Auth integration bootstrap')`);
    check((await sql('select count(*) from public.profiles')) === '6', 'auth-trigger-profiles-required');
  });
  // Both matrix jobs are required. Browser QA gets its own real Auth stack
  // so UI failures are reported without waiting for the expiry probes. The
  // separate security job continues to run every lifecycle/negative case below.
  if (scope === 'browser') {
    for (const [name, role] of [['training', 'training_admin'], ['trainer', 'trainer'], ['unassigned', 'trainer']]) await grant(people.admin, people[name], role);
    // Package 9: the profile page is checked for a learner, a trainer, a support-only account and the system administrator.
    people.support = await makePerson('support');
    await grant(people.admin, people.support, 'support');
    const sessions = [];
    for (const [name, path, expected] of [['admin', '/admin', 'مساحة عملك'], ['training', '/admin/training', 'مساحة التدريب'], ['lifecycle', '/my-courses', 'دوراتي']]) {
      sessions.push([path, expected, success(await people[name].client.auth.getSession(), 'browser-load-session').session]);
    }
    try { await checkHttpLoad({ apiOrigin: origin, publicKey, sessions, browserSessions: freshBrowserSessions, sql }); }
    catch (error) {
      throw new SafeFailure(error instanceof Error && error.message.startsWith('Disposable HTTP') ? error.message : 'isolated-browser-qa-failed');
    }
    console.log('PASS m2-isolated-browser-acceptance');
    return;
  }
  await caseOf('signed-jwt-tampering-rejected-by-postgrest', async () => {
    const valid = await token(people.admin);
    expectOk(await rpc(valid, 'access_context'));
    const parts = valid.split('.');
    const forged = payload(valid);
    forged.aal = 'aal2'; forged.user_metadata = { roles: ['system_admin', 'training_admin'] };
    parts[1] = Buffer.from(JSON.stringify(forged)).toString('base64url');
    check((await rpc(parts.join('.'), 'access_context')).status === 401, 'forged-claims-must-fail-signature');
    expectDenied(await rpc(null, 'admin_search_accounts'));
  });
  await caseOf('aal1-invalid-totp-and-consumed-challenge-replay-are-rejected', async () => {
    const admin = people.admin;
    const factor = await enroll(admin);
    admin.factor = factor;
    expectDenied(await rpc(await token(admin), 'admin_search_accounts'));
    const counter = Math.floor(Date.now() / 30000);
    const acceptedCodes = new Set(Array.from({ length: 7 }, (_, offset) => totp(factor.secret, counter + offset - 3)));
    let wrong = '000000';
    while (acceptedCodes.has(wrong)) wrong = String(Number(wrong) + 1).padStart(6, '0');
    let expiredCounter = counter - 20;
    while (acceptedCodes.has(totp(factor.secret, expiredCounter))) expiredCounter--;
    for (const invalidCode of [wrong, totp(factor.secret, expiredCounter)]) {
      const challenge = success(await admin.client.auth.mfa.challenge({ factorId: factor.id }), 'fixture-negative-challenge');
      const rejected = await admin.client.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code: invalidCode });
      check(rejected.error && ['mfa_verification_failed', 'mfa_verification_rejected'].includes(rejected.error.code), 'invalid-totp-must-be-rejected');
      const access = expectOk(await rpc(await token(admin), 'access_context'));
      // Owner decision 2026-11-15: the password (aal1) session is itself a full staff session.
      check(access.staff_verified === true && access.aal === 'aal1', 'password-session-is-staff-verified');
      expectOk(await rpc(await token(admin), 'admin_search_accounts'));
    }
    await verify(admin, factor, true);
    await sql("select private.enable_staff_mfa_confirmation('Activate tested broker on disposable CI stack')");
    check(await sql('select enforced from private.staff_mfa_policy') === 't', 'broker-policy-must-be-enforced');
    const access = expectOk(await rpc(await token(admin), 'access_context'));
    check(access.staff_verified && access.mfa_recent && access.roles.includes('system_admin'), 'trusted-aal2-and-amr-required');
    expectOk(await rpc(await token(admin), 'admin_search_accounts'));
  });
  await caseOf('fresh-challenge-totp-reuse-provider-behavior-is-characterized', async () => {
    // Separate synthetic account so this probe cannot disturb role/lifecycle fixtures.
    const person = await makePerson('mfa-edges');
    people.mfaEdges = person;
    await grant(people.admin, person, 'training_admin');
    person.factor = await enroll(person);
    // Avoid generating the first code at the very end of its 30-second step.
    const leftInStep = 30000 - Date.now() % 30000;
    if (leftInStep < 10000) await pause(leftInStep + 100);
    await verify(person, person.factor);
    const original = await token(person);
    const usedCode = totp(person.factor.secret, person.factor.lastCounter);
    const secondClient = client();
    const second = success(await secondClient.auth.signInWithPassword({ email: person.email, password: person.password }), 'fixture-second-mfa-session').session;
    check(second && payload(second.access_token).aal === 'aal1', 'second-session-must-start-at-aal1');
    check(payload(second.access_token).session_id !== payload(original).session_id, 'independent-mfa-session-required');
    expectDenied(await rpc(second.access_token, 'training_workspace'));
    const fresh = success(await secondClient.auth.mfa.challenge({ factorId: person.factor.id }), 'fixture-fresh-replay-challenge');
    check(Math.floor(Date.now() / 30000) <= person.factor.lastCounter + 1, 'reused-code-must-still-be-in-provider-window');
    const replay = await request(`/auth/v1/factors/${person.factor.id}/verify`, second.access_token, { challenge_id: fresh.id, code: usedCode });
    // Preserve the provider finding explicitly. Acceptance now requires SQL to
    // reject unconfirmed AAL2, plus atomic broker replay denial; Auth is not fixed.
    check(replay.status === 200 && replay.data?.access_token && payload(replay.data.access_token).aal === 'aal2', 'pinned-provider-reuse-contract-changed-review-required');
    const context = expectOk(await rpc(replay.data.access_token, 'access_context'));
    // TOTP no longer gates staff authority (2026-11-15); any valid session of an active staff member is authorized.
    check(context.staff_verified && context.mfa_recent, 'valid-session-is-staff-verified-without-totp');
    expectOk(await rpc(replay.data.access_token, 'training_workspace'));
    const rejected = await broker(replay.data.access_token, person.factor.id, usedCode);
    check(rejected.status === 409 && rejected.data?.code === 'mfa_code_reused', 'broker-must-reject-reused-code');
    check(!rejected.data?.access_token && !rejected.data?.refresh_token, 'replay-must-not-release-broker-tokens');
    expectOk(await rpc(original, 'training_workspace'));
    providerLimitations.push('fresh-challenge-totp-reuse-accepted-by-auth-but-denied-by-raz');
    console.log('OBSERVED provider-totp-reuse=accepted platform-staff-authority=password-session broker-replay=409 cloud-status=unverified');

    // Start a real 300-second challenge timer while unrelated cases run. Never
    // backdate Auth rows, alter service clocks, or shorten the provider policy.
    success(await person.client.auth.signInWithPassword({ email: person.email, password: person.password }), 'fixture-expiry-aal1-signin');
    check(payload(await token(person)).aal === 'aal1', 'challenge-expiry-fixture-must-start-at-aal1');
    expiringMfaChallenge = success(await person.client.auth.mfa.challenge({ factorId: person.factor.id }), 'fixture-expiring-mfa-challenge');
    const remaining = expiringMfaChallenge.expires_at * 1000 - Date.now();
    check(remaining >= 280000 && remaining <= 301000, 'provider-default-five-minute-challenge-required');
  });
  await caseOf('provider-aal2-cannot-register-or-reset-a-platform-trusted-factor', async () => {
    const person = await makePerson('factor-trust');
    await grant(people.admin, person, 'training_admin');
    person.factor = await enroll(person);
    await verify(person, person.factor);
    const alternate = { ...person, client: client() };
    success(await alternate.client.auth.signInWithPassword({ email: person.email, password: person.password }), 'factor-attack-signin');
    const usedCode = totp(person.factor.secret, person.factor.lastCounter);
    success(await alternate.client.auth.mfa.challengeAndVerify({ factorId: person.factor.id, code: usedCode }), 'factor-attack-provider-replay');
    const rogue = await enroll(alternate, 'Untrusted synthetic factor');
    let rejected = await broker(await token(alternate), rogue.id, totp(rogue.secret));
    check(rejected.status === 403 && rejected.data?.code === 'mfa_factor_confirmation_required' && !rejected.data?.access_token, 'new-factor-must-require-trusted-confirmation');
    success(await alternate.client.auth.mfa.challengeAndVerify({ factorId: rogue.id, code: totp(rogue.secret) }), 'factor-attack-direct-new-factor');
    expectDenied(await rpc(await token(alternate), 'training_workspace'));
    rejected = await broker(await token(alternate), rogue.id, totp(rogue.secret));
    check(rejected.status === 403 && !rejected.data?.access_token, 'provider-verification-must-not-approve-new-factor');
    // Simulate deletion of all provider factors through the local operator API.
    // This is a reset-state test, not a claim about which account UI can delete them.
    for (const item of [person.factor, rogue]) success(await operator.auth.admin.mfa.deleteFactor({ userId: person.id, id: item.id }), 'factor-reset-fixture-delete');
    success(await alternate.client.auth.signInWithPassword({ email: person.email, password: person.password }), 'factor-reset-signin');
    const replacement = await enroll(alternate, 'Unapproved replacement');
    rejected = await broker(await token(alternate), replacement.id, totp(replacement.secret));
    check(rejected.status === 403 && !rejected.data?.access_token, 'factor-deletion-must-not-reopen-first-enrollment');
    expectDenied(await rpc(await token(alternate), 'training_workspace'));
    console.log('OBSERVED provider-new-factor=allowed platform-factor-admission=denied reset-first-enrollment=denied');
  });
  await caseOf('concurrent-broker-replay-grants-at-most-one-independent-session', async () => {
    const person = await makePerson('mfa-concurrency');
    await grant(people.admin, person, 'training_admin');
    person.factor = await enroll(person);
    await verify(person, person.factor);
    const counter = person.factor.lastCounter;
    await pause(Math.max(0, (counter + 1) * 30000 - Date.now() + 100));
    const clients = [client(), client()];
    const sessions = await Promise.all(clients.map(async item => success(await item.auth.signInWithPassword({ email: person.email, password: person.password }), 'concurrent-signin').session));
    const current = totp(person.factor.secret);
    const outcomes = await Promise.all(sessions.map(session => broker(session.access_token, person.factor.id, current)));
    check(outcomes.filter(item => item.status === 200).length === 1, 'exactly-one-concurrent-broker-success');
    for (let i = 0; i < outcomes.length; i++) {
      const result = outcomes[i];
      if (result.status === 200) expectOk(await rpc(result.data.access_token, 'training_workspace'));
      else {
        check([409, 429].includes(result.status) && !result.data?.access_token, 'concurrent-replay-denied-without-tokens');
        expectDenied(await rpc(sessions[i].access_token, 'training_workspace'));
      }
    }
  });
  await caseOf('audit-read-quota-is-enforced-as-http-429-through-postgrest', async () => {
    const adminToken = await token(people.admin);
    const actor = literalUuid(people.admin.id);
    check(await sql(`select count(*) from private.audit_events where actor_id=${actor} and action='audit.read'`) === '0', 'empty-audit-read-fixture-required');
    const dryRun = await request('/rest/v1/rpc/admin_list_audit', adminToken, {}, 'POST', 'tx=rollback');
    check(dryRun.status === 400 && dryRun.data?.code === '22023', 'rollback-request-must-not-read-audit-data');
    for (let i = 0; i < 30; i++) {
      const events = expectOk(await rpc(adminToken, 'admin_list_audit'));
      check(Array.isArray(events) && events.length <= 100, 'bounded-audit-page-required');
    }
    for (let i = 0; i < 2; i++) {
      const limited = await rpc(adminToken, 'admin_list_audit');
      check(limited.status === 429 && limited.data?.code === 'PT429', 'audit-quota-must-return-http-429');
      check(!Array.isArray(limited.data), 'denied-audit-read-must-not-return-events');
    }
    check(await sql(`select count(*) from private.audit_events where actor_id=${actor} and action='audit.read'`) === '30', 'denied-audit-reads-must-not-create-events');
    expectOk(await rpc(adminToken, 'admin_search_accounts'));
    expectDenied(await rpc(await token(people.learner), 'admin_list_audit'));
  });
  await caseOf('provider-metadata-cannot-grant-roles-and-role-matrix-is-enforced', async () => {
    for (const [name, role] of [['training', 'training_admin'], ['trainer', 'trainer'], ['unassigned', 'trainer']]) {
      await grant(people.admin, people[name], role);
    }
    success(await people.learner.client.auth.updateUser({ data: { roles: ['system_admin', 'training_admin'], is_admin: true } }), 'fixture-metadata-update');
    success(await people.learner.client.auth.refreshSession(), 'fixture-metadata-refresh');
    const access = expectOk(await rpc(await token(people.learner), 'access_context'));
    check(access.roles.length === 0, 'metadata-must-not-grant-roles');
    for (const name of ['trainer', 'unassigned', 'learner']) expectDenied(await rpc(await token(people[name]), 'training_workspace'));
    // Package 8 part 1: the system administrator sees every area.
    expectOk(await rpc(await token(people.admin), 'training_workspace'));
    for (const name of ['training', 'trainer', 'unassigned', 'learner']) expectDenied(await rpc(await token(people[name]), 'admin_search_accounts'));
    expectOk(await rpc(await token(people.training), 'training_workspace'));
  });
  await caseOf('password-only-staff-session-is-authorized-and-scoped-by-role', async () => {
    const fresh = client();
    const session = success(await fresh.auth.signInWithPassword({ email: people.training.email, password: people.training.password }), 'password-only-signin').session;
    check(session && payload(session.access_token).aal === 'aal1', 'password-session-is-aal1');
    const access = expectOk(await rpc(session.access_token, 'access_context'));
    check(access.staff_verified && access.mfa_recent && access.roles.includes('training_admin'), 'password-session-is-a-staff-session');
    expectOk(await rpc(session.access_token, 'training_workspace'));
    expectDenied(await rpc(session.access_token, 'admin_search_accounts'));
    expectDenied(await rpc(await token(people.learner), 'training_workspace'));
  });
  await caseOf('admin-users-edge-function-lifecycle-through-real-auth', async () => {
    const edge = (accessToken, body) => request('/functions/v1/admin-users', accessToken, body);
    const asAdmin = async (body) => edge(await token(people.admin), body); // the 60 s test tokens expire mid-case
    const unique = randomBytes(5).toString('hex');
    const email = `edge-created-${unique}@example.test`;
    // Only an administrator with users.manage may call it; nobody else reaches Auth.
    for (const name of ['learner', 'training']) {
      const denied = await edge(await token(people[name]), { action: 'create', email, full_name: 'حساب تجريبي', roles: [] });
      check(denied.status === 403 && denied.data?.error === 'db_42501', 'edge-create-requires-users-manage');
    }
    const anonymous = await edge(publicKey, { action: 'create', email, full_name: 'حساب تجريبي', roles: [] });
    check(anonymous.status === 401 || anonymous.status === 403, 'edge-rejects-anon-key');
    check(await sql(`select count(*) from auth.users where email='${email}'`) === '0', 'edge-denied-create-must-not-create');
    // Create: temporary password shown once, account locked until it is changed.
    const created = await asAdmin({ action: 'create', email, full_name: 'حساب تجريبي مؤقت', roles: [] });
    check(created.status === 200 && created.data?.ok === true, `edge-create-succeeds (status ${created.status}, ${typeof created.data?.error === 'string' ? created.data.error : 'no-error-token'}${typeof created.data?.reason === 'string' ? ` ${created.data.reason}` : ''})`);
    const temporary = created.data.temporary_password;
    check(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/.test(temporary), 'edge-temporary-password-format');
    const duplicate = await asAdmin({ action: 'create', email: email.toUpperCase(), full_name: 'حساب تجريبي مؤقت', roles: [] });
    check(duplicate.status === 409, 'edge-duplicate-email-conflict');
    const newcomer = { id: created.data.user_id, email, password: temporary, client: client() };
    await fixtureSignIn(newcomer, 'edge-created-account-signin');
    const lockedToken = await token(newcomer);
    const lockedContext = expectOk(await rpc(lockedToken, 'access_context'));
    check(lockedContext.must_change_password === true && lockedContext.roles.length === 0 && lockedContext.permissions.length === 0, 'temporary-password-locks-context');
    expectDenied(await rpc(lockedToken, 'training_workspace'));
    check((await rpc(lockedToken, 'account_password_changed')).status >= 400, 'password-flag-needs-real-change');
    const own = await newcomer.client.auth.updateUser({ password: `Changed-${unique}-9x` });
    success(own, 'edge-created-account-password-change');
    expectOk(await rpc(await token(newcomer), 'account_password_changed'));
    check(expectOk(await rpc(await token(newcomer), 'access_context')).must_change_password === false, 'password-flag-clears-after-change');
    // Reset: the old password stops working, sessions end, the new temporary password locks the account again.
    const reset = await asAdmin({ action: 'set_password', user_id: newcomer.id });
    check(reset.status === 200 && /^[A-Za-z2-9]{4}-/.test(reset.data?.temporary_password), `edge-set-password-succeeds (status ${reset.status}, ${typeof reset.data?.error === 'string' ? reset.data.error : 'no-error-token'})`);
    check((await client().auth.signInWithPassword({ email, password: `Changed-${unique}-9x` })).error, 'old-password-must-stop-working');
    check(expectOk(await rpc(await token(newcomer), 'access_context')).session_valid === false, 'reset-must-end-existing-sessions');
    const second = { ...newcomer, password: reset.data.temporary_password, client: client() };
    await fixtureSignIn(second, 'edge-reset-account-signin');
    check(expectOk(await rpc(await token(second), 'access_context')).must_change_password === true, 'reset-must-lock-again');
    // Disable ends sign-in at Auth; enable restores it.
    const disabled = await asAdmin({ action: 'set_status', user_id: newcomer.id, enabled: false, reason: 'Disposable lifecycle check' });
    check(disabled.status === 200, 'edge-disable-succeeds');
    check((await client().auth.signInWithPassword({ email, password: reset.data.temporary_password })).error, 'disabled-account-must-not-sign-in');
    check(expectOk(await rpc(await token(second), 'access_context')).session_valid === false, 'disable-must-end-sessions');
    const enabled = await asAdmin({ action: 'set_status', user_id: newcomer.id, enabled: true, reason: 'Disposable lifecycle check' });
    check(enabled.status === 200, 'edge-enable-succeeds');
    await fixtureSignIn({ ...newcomer, password: reset.data.temporary_password, client: client() }, 'enabled-account-signin');
    // Email change.
    const moved = `edge-moved-${unique}@example.test`;
    const emailChange = await asAdmin({ action: 'set_email', user_id: newcomer.id, email: moved });
    check(emailChange.status === 200 && emailChange.data?.email === moved, 'edge-set-email-succeeds');
    await fixtureSignIn({ ...newcomer, email: moved, password: reset.data.temporary_password, client: client() }, 'moved-email-signin');
    // Protections: no self-service, and the other administrator-only rules hold.
    const adminSelf = people.admin.id;
    check((await asAdmin({ action: 'set_password', user_id: adminSelf })).status === 409, 'edge-no-self-password-reset');
    check((await asAdmin({ action: 'set_status', user_id: adminSelf, enabled: false, reason: 'Disposable lifecycle check' })).status === 409, 'edge-no-self-disable');
    check((await edge(await token(people.training), { action: 'set_password', user_id: newcomer.id })).status === 403, 'edge-password-reset-requires-users-manage');
    // Audit holds the actions but never a password.
    check(Number(await sql(`select count(*) from private.audit_events where target_user_id=${literalUuid(newcomer.id)} and action in ('users.create','users.password_set','users.email_change','accounts.disable','accounts.enable','account.password_changed')`)) >= 6, 'edge-actions-must-be-audited');
    for (const secret of [temporary, reset.data.temporary_password]) {
      check(await sql(`select count(*) from private.audit_events where details::text like '%${secret}%' or reason like '%${secret}%'`) === '0', 'audit-must-not-hold-passwords');
    }
  });
  let offering;
  await caseOf('trainer-assignment-is-scoped-through-real-postgrest', async () => {
    const save = async (entity, values) => expectOk(await rpc(await token(people.training), 'training_save', {
      entity, payload: values, expected_version: 0, reason,
    }));
    const category = await save('category', { name: 'Auth QA category', slug: 'auth-qa-category', active: true });
    const course = await save('course', { title: 'Auth QA course', slug: 'auth-qa-course', summary: 'Disposable local course fixture.',
      audience: 'Synthetic accounts', outcomes: ['Verify authorization'], prerequisites: '', category_id: category.id });
    // The trainer profile is created by the role grant itself (trainers are users).
    const trainer = expectOk(await rpc(await token(people.training), 'training_workspace')).trainers.find((item) => item.user_id === people.trainer.id);
    check(Boolean(trainer?.active), 'trainer-profile-created-by-role-grant');
    offering = await save('offering', { course_id: course.id, starts_at: '2099-01-10T09:00:00Z', ends_at: '2099-01-10T11:00:00Z',
      registration_opens_at: '2099-01-01T00:00:00Z', registration_closes_at: '2099-01-09T00:00:00Z', delivery_mode: 'online',
      location: '', price_halalas: 0, capacity: 10, attendance_threshold_bps: 8000, completion_requirements: 'Attend the fixture session.' });
    offering = expectOk(await rpc(await token(people.training), 'training_assign_trainer', {
      offering_id: offering.id, trainer_id: trainer.id, enabled: true, expected_version: offering.version, reason,
    }));
    const own = expectOk(await rpc(await token(people.trainer), 'training_offering_context', { offering_id: offering.id }));
    check(own.offering.id === offering.id && own.enrollment === null, 'assigned-trainer-context-required');
    check(own.trainers.every(row => !('user_id' in row) && !('email' in row)), 'trainer-account-fields-must-stay-private');
    for (const name of ['unassigned', 'learner']) expectDenied(await rpc(await token(people[name]), 'training_offering_context', { offering_id: offering.id }));
    expectOk(await rpc(await token(people.admin), 'training_offering_context', { offering_id: offering.id }));
    const catalog = expectOk(await rpc(null, 'training_catalog'));
    check(catalog.courses.length === 0 && catalog.offerings.length === 0, 'drafts-must-remain-private');
    const boundedCatalog = expectOk(await rpc(null, 'training_catalog_page'));
    check(boundedCatalog.courses.length === 0 && boundedCatalog.has_more === false, 'bounded-catalog-must-hide-drafts');
    const publicCourse = expectOk(await rpc(null, 'training_public_course', { course_slug: course.slug }));
    check(publicCourse.course === null && publicCourse.selected_offering === null && publicCourse.sessions.length === 0,
      'single-course-reader-must-hide-draft-program');
  });
  await caseOf('private-storage-policies-block-other-users-through-real-storage-api', async () => {
    // Real Storage service + RLS on storage.objects. Material files are visible only to the
    // uploader, learning editors and enrolled learners; nobody can overwrite or delete.
    const bucket = 'raz-files';
    const bytes = new TextEncoder().encode('%PDF-1.4\n% synthetic fixture\n');
    const trainingToken = await token(people.training);
    const materialId = expectOk(await rpc(trainingToken, 'learning_material_save', {
      target_offering: offering.id, material_id: null, title: 'Storage QA material', body: 'Synthetic material.', url: '',
      published: true, available_from: '2020-01-01T00:00:00Z', available_until: null, expected_version: 0 }));
    check(typeof materialId === 'string' && /^[0-9a-f-]{36}$/.test(materialId), 'material-id-required');
    const prepared = expectOk(await rpc(trainingToken, 'file_upload_prepare', {
      purpose: 'material', parent: materialId, file_name: 'notes.pdf', mime: 'application/pdf', size: bytes.length, submission_request: null }));
    check(prepared.bucket === bucket && /^[0-9a-f-]{36}$/.test(prepared.path), 'prepared-object-required');
    // A learner who did not prepare the file cannot obtain an upload URL, upload directly, or confirm it.
    const stranger = people.learner.client.storage.from(bucket);
    check(((await stranger.createSignedUploadUrl(prepared.path)).error), 'other-user-upload-url-must-be-denied');
    check(((await stranger.upload(prepared.path, bytes, { contentType: 'application/pdf', upsert: false })).error), 'other-user-direct-upload-must-be-denied');
    check(((await client().storage.from(bucket).createSignedUploadUrl(prepared.path)).error), 'anonymous-upload-url-must-be-denied');
    expectDenied(await rpc(await token(people.learner), 'file_upload_confirm', { target: prepared.id }));
    // The preparer uploads once through a signed URL created under their own session, then confirms.
    const owner = people.training.client.storage.from(bucket);
    const signed = success(await owner.createSignedUploadUrl(prepared.path), 'owner-signed-upload-url');
    success(await owner.uploadToSignedUrl(prepared.path, signed.token, bytes, { contentType: 'application/pdf', upsert: false }), 'owner-signed-upload');
    check(expectOk(await rpc(trainingToken, 'file_upload_confirm', { target: prepared.id })).status === 'ready', 'confirmed-file-required');
    // Reads: the editor gets a signed URL; an unrelated learner, an unassigned trainer and anonymous callers do not.
    success(await owner.createSignedUrl(prepared.path, 60, { download: 'notes.pdf' }), 'editor-signed-download-url');
    for (const name of ['learner', 'unassigned']) {
      const reader = people[name].client.storage.from(bucket);
      check((await reader.createSignedUrl(prepared.path, 60)).error, `${name}-signed-url-must-be-denied`);
      check((await reader.download(prepared.path)).error, `${name}-download-must-be-denied`);
    }
    check((await client().storage.from(bucket).createSignedUrl(prepared.path, 60)).error, 'anonymous-signed-url-must-be-denied');
    // Enrolled learner: reads through the real Storage API, cannot write, and loses access when the enrollment is cancelled.
    const enrolled = await makePerson('enrolled');
    await sql(`insert into public.enrollments(learner_id,offering_id,status) values ('${enrolled.id}','${offering.id}','active')`);
    const enrolledStore = enrolled.client.storage.from(bucket);
    success(await enrolledStore.createSignedUrl(prepared.path, 60, { download: 'notes.pdf' }), 'enrolled-signed-download-url');
    const downloaded = success(await enrolledStore.download(prepared.path), 'enrolled-download');
    check((await downloaded.arrayBuffer()).byteLength === bytes.length, 'enrolled-download-size-required');
    check((await enrolledStore.upload(prepared.path, bytes, { contentType: 'application/pdf', upsert: true })).error, 'enrolled-overwrite-must-be-denied');
    const enrolledRemoved = await enrolledStore.remove([prepared.path]);
    check(!enrolledRemoved.error && enrolledRemoved.data.length === 0, 'enrolled-delete-must-remove-nothing');
    await sql(`update public.enrollments set status='cancelled' where learner_id='${enrolled.id}' and offering_id='${offering.id}'`);
    check((await enrolledStore.createSignedUrl(prepared.path, 60)).error, 'cancelled-enrollment-signed-url-must-be-denied');
    check((await enrolledStore.download(prepared.path)).error, 'cancelled-enrollment-download-must-be-denied');
    // No overwrite, no delete: even the uploader cannot replace or remove the stored object.
    check((await owner.upload(prepared.path, bytes, { contentType: 'application/pdf', upsert: true })).error, 'overwrite-must-be-denied');
    const removed = await owner.remove([prepared.path]);
    check(!removed.error && removed.data.length === 0, 'delete-must-remove-nothing');
    check(await sql(`select count(*) from storage.objects where bucket_id='${bucket}' and name='${prepared.path}'`) === '1', 'object-must-still-exist');
    success(await owner.createSignedUrl(prepared.path, 60), 'editor-can-still-read');
    // Service-side bucket limits are enforced by Storage itself.
    const limits = await sql(`select public::text||':'||file_size_limit||':'||array_length(allowed_mime_types,1) from storage.buckets where id='${bucket}'`);
    check(limits === 'false:10485760:7', 'private-bucket-limits-required');
    for (const type of ['text/html', 'image/svg+xml', 'application/javascript']) {
      check(!(await sql(`select 1 from storage.buckets where id='${bucket}' and '${type}'=any(allowed_mime_types)`)), `bucket-must-exclude-${type.replace(/\W/g, '-')}`);
    }
  });
  await caseOf('role-revocation-denies-retained-provider-signed-token', async () => {
    const retained = await token(people.trainer);
    await grant(people.admin, people.trainer, 'trainer', false);
    expectDenied(await rpc(retained, 'training_offering_context', { offering_id: offering.id }));
    check(!expectOk(await rpc(retained, 'access_context')).roles.includes('trainer'), 'retained-token-must-observe-revocation');
    await grant(people.admin, people.trainer, 'trainer');
    expectOk(await rpc(retained, 'training_offering_context', { offering_id: offering.id }));
  });
  await caseOf('session-revocation-denies-retained-token-and-allows-new-sign-in', async () => {
    const retained = await token(people.trainer);
    expectOk(await rpc(await token(people.admin), 'admin_revoke_sessions', { target_user_id: people.trainer.id, reason }));
    expectDenied(await rpc(retained, 'training_offering_context', { offering_id: offering.id }));
    check(expectOk(await rpc(retained, 'access_context')).session_valid === false, 'revoked-session-must-fail');
    success(await people.trainer.client.auth.signInWithPassword({ email: people.trainer.email, password: people.trainer.password }), 'fixture-new-sign-in');
    const current = await token(people.trainer);
    check(payload(current).session_id !== payload(retained).session_id, 'new-provider-session-required');
    expectOk(await rpc(current, 'training_offering_context', { offering_id: offering.id }));
  });
  await caseOf('account-disable-and-reenable-never-revive-retained-session', async () => {
    const trainer = people.trainer;
    const retained = await token(trainer);
    expectOk(await rpc(await token(people.admin), 'admin_set_account_status', { target_user_id: trainer.id, enabled: false, reason }));
    const disabled = expectOk(await rpc(retained, 'access_context'));
    check(disabled.status === 'disabled' && !disabled.session_valid && disabled.roles.length === 0, 'disabled-account-must-have-no-access');
    expectDenied(await rpc(retained, 'training_offering_context', { offering_id: offering.id }));
    expectOk(await rpc(await token(people.admin), 'admin_set_account_status', { target_user_id: trainer.id, enabled: true, reason }));
    const restored = expectOk(await rpc(retained, 'access_context'));
    check(restored.status === 'active' && !restored.session_valid, 'reenable-must-not-restore-old-session');
    expectDenied(await rpc(retained, 'training_offering_context', { offering_id: offering.id }));
    success(await trainer.client.auth.signInWithPassword({ email: trainer.email, password: trainer.password }), 'fixture-enabled-sign-in');
    expectOk(await rpc(await token(trainer), 'training_offering_context', { offering_id: offering.id }));
  });
  await caseOf('refresh-rotation-and-signout-invalidate-old-private-access', async () => {
    const learner = people.learner;
    const before = success(await learner.client.auth.getSession(), 'fixture-refresh-before').session;
    const refreshed = success(await learner.client.auth.refreshSession(), 'fixture-refresh-rotation').session;
    check(before.refresh_token !== refreshed.refresh_token, 'refresh-token-must-rotate');
    check(payload(before.access_token).session_id === payload(refreshed.access_token).session_id, 'refresh-keeps-session-identity');
    check(expectOk(await rpc(refreshed.access_token, 'access_context')).session_valid, 'refreshed-session-must-work');
    expectOk(await rpc(refreshed.access_token, 'revoke_current_session'));
    success(await learner.client.auth.signOut({ scope: 'local' }), 'fixture-provider-signout');
    expectDenied(await rpc(refreshed.access_token, 'training_my_enrollments'));
    const oldRefresh = await client().auth.refreshSession({ refresh_token: refreshed.refresh_token });
    check(oldRefresh.error, 'signed-out-refresh-must-fail');
    const identity = literalUuid(payload(refreshed.access_token).session_id);
    check(await sql(`select count(*) from auth.sessions where id=${identity}`) === '0', 'provider-signout-must-remove-session');
  });
  await caseOf('factor-deletion-denies-retained-session-with-another-factor-present', async () => {
    const trainer = people.trainer;
    const second = await enroll(trainer, 'Second synthetic CI factor');
    await verify(trainer, second);
    const retained = await token(trainer);
    check(await sql(`select factor_id::text from auth.sessions where id=${literalUuid(payload(retained).session_id)}`) === second.id, 'session-must-use-second-factor');
    // GoTrue deletes active sessions when a verified factor is deleted. This
    // integration case proves that lifecycle outcome, not an isolated SQL-factor
    // predicate branch. The latter is covered separately by access-control.test.ts.
    success(await operator.auth.admin.mfa.deleteFactor({ userId: trainer.id, id: second.id }), 'fixture-factor-delete');
    const remaining = success(await operator.auth.admin.mfa.listFactors({ userId: trainer.id }), 'fixture-factor-list').factors;
    check(remaining.some(f => f.id === trainer.factor.id && f.status === 'verified'), 'other-verified-factor-must-remain');
    expectDenied(await rpc(retained, 'training_offering_context', { offering_id: offering.id }));
    success(await trainer.client.auth.signInWithPassword({ email: trainer.email, password: trainer.password }), 'fixture-factor-recovery-signin');
    await verify(trainer, trainer.factor);
    expectOk(await rpc(await token(trainer), 'training_offering_context', { offering_id: offering.id }));
  });
  await caseOf('provider-issued-access-token-expires-without-client-auto-refresh', async () => {
    const claims = payload(expiryToken);
    // PostgREST explicitly accepts 30 seconds of clock skew for exp/iat/nbf.
    // Wait beyond that documented tolerance, rather than expecting rejection
    // immediately at exp. Keep the token unchanged and automatic refresh off.
    // https://docs.postgrest.org/en/stable/references/auth.html#time-based-claims-validation
    const remaining = claims.exp * 1000 + 31500 - Date.now();
    check(remaining <= 92000, 'bounded-expiry-wait');
    let wait = Math.max(0, remaining);
    while (wait > 0) { const slice = Math.min(wait, 20000); await pause(slice); wait -= slice; }
    const expired = await rpc(expiryToken, 'access_context');
    check(expired.status === 401, `expired-signed-token-must-fail-http-${expired.status}`);
    success(await people.lifecycle.client.auth.refreshSession(), 'fixture-expired-access-refresh');
    check(expectOk(await rpc(await token(people.lifecycle), 'access_context')).session_valid, 'refresh-after-access-expiry-must-work');
  });
  await caseOf('expired-mfa-challenge-rejects-current-code-and-fresh-challenge-recovers', async () => {
    const person = people.mfaEdges;
    const deadline = expiringMfaChallenge.expires_at * 1000 + 1500;
    check(deadline - Date.now() <= 302000, 'bounded-mfa-challenge-expiry-wait');
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      console.log(`INFO waiting-for-real-mfa-challenge-expiry seconds=${Math.ceil(remaining / 1000)}`);
      await pause(Math.min(remaining, 45000));
    }
    // Refresh the short-lived AAL1 access token, not the challenge. A current
    // TOTP distinguishes challenge expiry from a stale/incorrect code.
    const before = await token(person);
    check(payload(before).aal === 'aal1', 'expired-challenge-must-be-tested-from-aal1');
    const currentCode = totp(person.factor.secret);
    const expired = await request(`/auth/v1/factors/${person.factor.id}/verify`, before, { challenge_id: expiringMfaChallenge.id, code: currentCode });
    const errorCode = expired.data?.error_code ?? expired.data?.code;
    check(expired.status === 422 && errorCode === 'mfa_challenge_expired', 'expired-mfa-challenge-must-fail-with-specific-error');
    check(!expired.data?.access_token && !expired.data?.refresh_token, 'expired-challenge-must-not-issue-tokens');
    const deniedContext = expectOk(await rpc(before, 'access_context'));
    check(deniedContext.session_valid && deniedContext.staff_verified && deniedContext.aal === 'aal1', 'expired-challenge-leaves-a-valid-password-session');
    expectOk(await rpc(before, 'training_workspace'));
    const accepted = await verify(person, person.factor);
    check(payload(accepted.access_token).aal === 'aal2', 'fresh-broker-challenge-must-elevate-valid-code');
    expectOk(await rpc(accepted.access_token, 'training_workspace'));
  });
  await caseOf('deleting-last-factor-keeps-password-only-staff-access', async () => {
    const person = people.mfaEdges;
    const retained = await token(person);
    success(await operator.auth.admin.mfa.deleteFactor({ userId: person.id, id: person.factor.id }), 'fixture-last-factor-delete');
    const remaining = success(await operator.auth.admin.mfa.listFactors({ userId: person.id }), 'fixture-no-factors-list').factors;
    check(remaining.length === 0, 'no-factor-must-remain');
    expectOk(await rpc(retained, 'training_workspace'));
    success(await person.client.auth.signInWithPassword({ email: person.email, password: person.password }), 'fixture-no-factor-password-signin');
    const after = await token(person);
    const context = expectOk(await rpc(after, 'access_context'));
    check(context.session_valid && context.roles.includes('training_admin') && context.staff_verified && context.aal === 'aal1', 'password-only-session-is-staff-authority');
    expectOk(await rpc(after, 'training_workspace'));
    // No replacement factor or recovery privilege is granted by this test.
  });
  await caseOf('operator-recovery-rotates-password-and-requires-a-new-confirmed-factor', async () => {
    const person = people.mfaEdges;
    const oldPassword = person.password;
    const retained = await token(person);
    expectOk(await rpc(await token(people.admin), 'admin_revoke_sessions', { target_user_id: person.id, reason }));
    person.password = `R!e9-${randomBytes(20).toString('base64url')}`;
    success(await operator.auth.admin.updateUserById(person.id, { password: person.password }), 'recovery-password-rotation');
    check((await client().auth.signInWithPassword({ email: person.email, password: oldPassword })).error, 'old-password-must-fail');
    expectDenied(await rpc(retained, 'training_workspace'));
    success(await person.client.auth.signInWithPassword({ email: person.email, password: person.password }), 'recovery-new-password-signin');
    expectDenied(await rpc(await token(person), 'training_workspace'));
    person.factor = await enroll(person, 'Replacement recovery factor');
    const unapproved = await broker(await token(person), person.factor.id, totp(person.factor.secret));
    check(unapproved.status === 403, 'recovery-factor-must-wait-for-operator-approval');
    await sql(`select private.approve_staff_mfa_recovery(${literalUuid(person.id)},${literalUuid(person.factor.id)},'Verified synthetic identity and password rotation')`);
    await verify(person, person.factor);
    expectOk(await rpc(await token(person), 'training_workspace'));
    check(await sql('select enforced from private.staff_mfa_policy') === 't', 'recovery-must-not-disable-mfa-policy');
  });
  await caseOf('bounded-http-load-with-real-catalog-and-authenticated-pages', async () => {
    const sessions = [];
    for (const [name, path, expected] of [['admin', '/admin', 'مساحة عملك'], ['training', '/admin/training', 'مساحة التدريب'], ['lifecycle', '/my-courses', 'دوراتي']]) {
      await token(people[name]);
      sessions.push([path, expected, success(await people[name].client.auth.getSession(), 'http-load-session').session]);
    }
    try { await checkHttpLoad({ apiOrigin: origin, publicKey, sessions, sql }); }
    catch (error) {
      // Only this runner's fixed messages/paths are safe; no service payloads.
      const message = error instanceof Error && /^(Disposable HTTP|HTTP load response failed: \/|HTTP fixture|Exactly twenty)/.test(error.message) ? error.message : 'isolated-http-load-failed';
      throw new SafeFailure(message);
    }
  });
  console.log(`RESULT local-auth-integration-summary cases=${passed} retired_mfa_cases=${skipped} provider_limitations=${providerLimitations.length} platform_security_failures=0`);
  for (const limitation of providerLimitations) console.log(`PROVIDER_LIMITATION ${limitation}`);
  activeCase = 'm2-auth-acceptance';
  // Since 2026-11-15 acceptance requires the password-only staff definition, not an enforced TOTP policy.
  check(await sql("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='mfa_recent' and p.prosrc like '%staff_verified()%' and p.prosrc not like '%amr%'") === '1', 'acceptance-requires-password-only-staff-policy');
  // This passes only platform enforcement in the isolated stack. It is not
  // cloud activation, browser acceptance, or M2 signoff.
  console.log('PASS m2-auth-acceptance');
}

main().catch(error => {
  // Only static labels and provider error codes; never stack traces or payloads.
  const label = error instanceof SafeFailure ? error.message : 'unexpected-local-test-failure';
  console.error(`FAIL ${activeCase} ${label}`);
  process.exitCode = 1;
});
