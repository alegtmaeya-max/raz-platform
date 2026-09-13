import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { verifyStaffCode } from '../src/lib/staff-mfa';

const factorId = '11111111-1111-4111-8111-111111111111';
const user = { id: '22222222-2222-4222-8222-222222222222' };
const jwt = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.${Buffer.from('synthetic-signature').toString('base64url')}`;
const signedIn = { access_token: jwt, refresh_token: 'synthetic-test-refresh', user };
function backend(status: number, body: unknown, sessionUser: unknown = user) {
  const requests: { path: string; body: unknown }[] = [];
  const client = createClient('https://staff-mfa.invalid', 'unit-test-public-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      requests.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify(path.endsWith('/user') ? sessionUser : body), {
        status: path.endsWith('/user') ? 200 : status, headers: { 'Content-Type': 'application/json' },
      });
    } },
  });
  return { client, requests };
}

test('MFA uses the broker and persists its confirmed session before announcing success', async () => {
  const api = backend(200, signedIn);
  assert.equal((await verifyStaffCode(api.client, factorId, '012345')).verified, true);
  assert.deepEqual(api.requests.map(r => r.path), ['/functions/v1/staff-mfa-verify', '/auth/v1/user']);
  assert.deepEqual(api.requests[0].body, { factorId, code: '012345' });
  assert.equal((await api.client.auth.getSession()).data.session?.access_token, jwt);
});

test('broker rejection never installs a provider token or triggers a direct MFA fallback', async () => {
  for (const [status, code] of [[409, 'mfa_code_reused'], [429, 'over_request_rate_limit'], [422, 'mfa_challenge_expired'], [403, 'mfa_verification_rejected']] as const) {
    const api = backend(status, { code, message: 'private provider detail', ...signedIn });
    const result = await verifyStaffCode(api.client, factorId, '012345');
    assert.equal(result.verified, false);
    assert.equal(result.codeInvalid, false);
    assert.equal(result.message.includes('private provider detail'), false);
    assert.equal(api.requests.length, 1);
    assert.equal((await api.client.auth.getSession()).data.session, null);
    if (code === 'mfa_code_reused') assert.match(result.message, /استُخدم هذا الرمز/);
  }
});

test('only an invalid provider code marks the input invalid', async () => {
  const result = await verifyStaffCode(backend(422, { code: 'mfa_verification_failed' }).client, factorId, '012345');
  assert.equal(result.verified, false);
  assert.equal(result.codeInvalid, true);
  for (const status of [401, 403, 503]) {
    const failed = await verifyStaffCode(backend(status, { code: 'verification_unavailable' }).client, factorId, '012345');
    assert.equal(failed.codeInvalid, false);
    assert.equal(failed.verified, false);
  }
});

test('incomplete broker success cannot install a session or navigate', async () => {
  for (const body of [{}, { ...signedIn, access_token: '' }, { ...signedIn, refresh_token: '' }, { ...signedIn, user: null }]) {
    const api = backend(200, body);
    assert.equal((await verifyStaffCode(api.client, factorId, '012345')).verified, false);
    assert.equal(api.requests.length, 1);
  }
});

test('a session identity mismatch cannot announce successful staff verification', async () => {
  const api = backend(200, signedIn, { id: '33333333-3333-4333-8333-333333333333' });
  assert.equal((await verifyStaffCode(api.client, factorId, '012345')).verified, false);
});

test('transport and malformed-error responses preserve the input without exposing details', async () => {
  const api = backend(503, 'private provider detail');
  let result = await verifyStaffCode(api.client, factorId, '012345');
  assert.equal(result.verified, false);
  assert.equal(result.codeInvalid, false);
  api.client.functions.invoke = async () => { throw new Error('private transport detail'); };
  result = await verifyStaffCode(api.client, factorId, '012345');
  assert.equal(result.verified, false);
  assert.equal(result.codeInvalid, false);
  assert.equal(result.message.includes('private transport detail'), false);
});
