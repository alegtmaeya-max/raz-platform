import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient, AuthRetryableFetchError } from '@supabase/supabase-js';
import { verifyStaffCode } from '../src/lib/staff-mfa';

const factorId = '11111111-1111-4111-8111-111111111111';
const signedIn = {
  access_token: 'synthetic-test-access', refresh_token: 'synthetic-test-refresh', token_type: 'bearer', expires_in: 3600,
  user: { id: '22222222-2222-4222-8222-222222222222' },
};
type Reply = { status: number; body: unknown };
function provider(reply: (path: string) => Reply) {
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  let challenges = 0;
  const client = createClient('https://staff-mfa.invalid', 'unit-test-public-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      requests.push({ path, body: JSON.parse(String(init?.body ?? '{}')) });
      const response = reply(path);
      const body = response.body === 'challenge' ? { id: `synthetic-challenge-${++challenges}`, type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 } : response.body;
      return new Response(JSON.stringify(body), { status: response.status, headers: { 'Content-Type': 'application/json', 'X-Supabase-Api-Version': '2024-01-01' } });
    } },
  });
  return { mfa: client.auth.mfa, requests };
}
const verificationReply = (status: number, body: unknown) => provider(path => path.endsWith('/challenge')
  ? { status: 200, body: 'challenge' } : { status, body });

test('each deliberate MFA attempt uses a fresh provider challenge before verifying the code', async () => {
  const backend = verificationReply(200, signedIn);
  assert.equal((await verifyStaffCode(backend.mfa, factorId, '012345')).verified, true);
  assert.equal((await verifyStaffCode(backend.mfa, factorId, '654321')).verified, true);
  assert.deepEqual(backend.requests.map(r => r.path), [
    `/auth/v1/factors/${factorId}/challenge`, `/auth/v1/factors/${factorId}/verify`,
    `/auth/v1/factors/${factorId}/challenge`, `/auth/v1/factors/${factorId}/verify`,
  ]);
  assert.deepEqual(backend.requests[1].body, { challenge_id: 'synthetic-challenge-1', code: '012345' });
  assert.deepEqual(backend.requests[3].body, { challenge_id: 'synthetic-challenge-2', code: '654321' });
});

test('challenge expiry and verification-hook rejection do not mislabel a correct code as invalid', async () => {
  const wrong = await verifyStaffCode(verificationReply(422, { code: 'mfa_verification_failed', msg: 'private detail' }).mfa, factorId, '012345');
  assert.equal(wrong.codeInvalid, true);
  for (const [status, code] of [[422, 'mfa_challenge_expired'], [403, 'mfa_verification_rejected']] as const) {
    const backend = verificationReply(status, { code, msg: 'private detail' });
    const result = await verifyStaffCode(backend.mfa, factorId, '012345');
    assert.equal(result.verified, false);
    assert.equal(result.codeInvalid, false);
    assert.notEqual(result.message, wrong.message);
    assert.equal(result.message.includes('private detail'), false);
    assert.equal(backend.requests.length, 2, 'no automatic retries');
    assert.match(result.message, code === 'mfa_challenge_expired' ? /مهلة طلب التحقق/ : /سجّل الدخول من جديد/);
  }
});

test('rate limits from either MFA step preserve the input and never trigger automatic verification retries', async () => {
  for (const phase of ['challenge', 'verify']) {
    for (const [status, code] of [[429, 'unrecognized'], [400, 'over_request_rate_limit']] as const) {
      const backend = provider(path => path.endsWith(`/${phase}`) ? { status, body: { code, msg: 'private detail' } } : { status: 200, body: 'challenge' });
      const result = await verifyStaffCode(backend.mfa, factorId, '012345');
      assert.equal(result.verified, false);
      assert.equal(result.codeInvalid, false);
      assert.match(result.message, /حد المحاولات/);
      assert.equal(backend.requests.length, phase === 'challenge' ? 1 : 2);
    }
  }
});

test('missing factors, sessions and service failures remain separate from a mistyped MFA code', async () => {
  for (const [status, code] of [[422, 'mfa_factor_not_found'], [401, 'bad_jwt'], [503, 'unexpected_failure'], [400, 'unknown_future_error']] as const) {
    const backend = provider(() => ({ status, body: { code, msg: 'private detail' } }));
    const result = await verifyStaffCode(backend.mfa, factorId, '012345');
    assert.equal(result.verified, false);
    assert.equal(result.codeInvalid, false);
    assert.equal(result.message.includes('private detail'), false);
    assert.equal(backend.requests.length, 1, 'failed challenge must stop before verification');
  }
});

test('an incomplete successful MFA response cannot announce success or allow navigation', async () => {
  for (const body of [{}, { ...signedIn, access_token: '' }, { ...signedIn, refresh_token: '' }, { ...signedIn, user: null }]) {
    const backend = verificationReply(200, body);
    const result = await verifyStaffCode(backend.mfa, factorId, '012345');
    assert.equal(result.verified, false);
    assert.equal(result.codeInvalid, false);
    assert.equal(backend.requests.length, 2);
  }
});

test('returned and thrown MFA transport failures retain the input without exposing provider details', async () => {
  const error = new AuthRetryableFetchError('private transport detail', 0);
  const returned = { challengeAndVerify: async () => ({ data: null, error }) } satisfies Parameters<typeof verifyStaffCode>[0];
  const thrown = { challengeAndVerify: async () => { throw new Error('private transport detail'); } } satisfies Parameters<typeof verifyStaffCode>[0];
  for (const mfa of [returned, thrown]) {
    const result = await verifyStaffCode(mfa, factorId, '012345');
    assert.equal(result.verified, false);
    assert.equal(result.codeInvalid, false);
    assert.equal(result.message.includes('private transport detail'), false);
  }
});
