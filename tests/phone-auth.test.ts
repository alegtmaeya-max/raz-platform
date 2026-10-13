import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient, AuthRetryableFetchError } from '@supabase/supabase-js';
import { requestPhoneCode, verifyPhoneCode } from '../src/lib/phone-auth';

// Real SDK serialization and error decoding; every request stays in this in-memory fetch.
function provider(status: number, body: unknown) {
  const requests: { url: string; method: string; body: Record<string, unknown> }[] = [];
  const client = createClient('https://phone-auth.invalid', 'unit-test-public-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, init) => {
      requests.push({ url: String(url), method: init?.method ?? 'GET', body: JSON.parse(String(init?.body ?? '{}')) });
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Supabase-Api-Version': '2024-01-01' } });
    } },
  });
  return { auth: client.auth, requests };
}
const phone = '+966500000001';

test('OTP requests keep access-only creation disabled and hide account-specific rejection', async () => {
  const acceptedProvider = provider(200, {});
  const accepted = await requestPhoneCode(acceptedProvider.auth, phone, 'test-captcha');
  assert.equal(accepted.showCodeEntry, true);
  assert.equal(acceptedProvider.requests.length, 1);
  assert.deepEqual(acceptedProvider.requests[0], {
    url: 'https://phone-auth.invalid/auth/v1/otp', method: 'POST',
    body: { phone, data: {}, create_user: false, gotrue_meta_security: { captcha_token: 'test-captcha' }, channel: 'sms' },
  });
  for (const code of ['user_not_found', 'otp_disabled', 'signup_disabled', 'user_banned', 'invalid_credentials']) {
    const rejected = provider(400, { code, msg: `private provider detail: ${code}` });
    assert.deepEqual(await requestPhoneCode(rejected.auth, phone, 'test-captcha'), accepted, code);
  }
});

test('unknown OTP request rejections cannot advance to code entry', async () => {
  for (const [status, code] of [[400, 'unknown_future_error'], [401, 'bad_jwt'], [403, 'forbidden']] as const) {
    const backend = provider(status, { code, msg: 'private provider detail' });
    const result = await requestPhoneCode(backend.auth, phone, 'test-captcha');
    assert.equal(result.showCodeEntry, false, code);
    assert.match(result.message, /تعذر الاتصال بخدمة الدخول/);
    assert.equal(result.message.includes('private provider detail'), false);
    assert.equal(backend.requests.length, 1);
  }
});

test('a rejected CAPTCHA or unavailable provider cannot advance to OTP entry', async () => {
  for (const [status, code] of [[400, 'captcha_failed'], [400, 'phone_provider_disabled'], [500, 'unexpected_failure'], [503, 'unexpected_failure'], [408, 'request_timeout']] as const) {
    const backend = provider(status, { code, msg: 'private provider detail' });
    const result = await requestPhoneCode(backend.auth, phone, 'test-captcha');
    assert.equal(result.showCodeEntry, false, code);
    assert.ok(result.message);
    assert.equal(result.message.includes('private provider detail'), false);
    assert.equal(backend.requests.length, 1);
  }
});

test('rate limits remain retry-later feedback during both sending and verification', async () => {
  for (const [status, code] of [[429, 'unrecognized'], [400, 'over_request_rate_limit'], [400, 'over_sms_send_rate_limit']] as const) {
    const backend = provider(status, { code, msg: 'private provider detail' });
    const sent = await requestPhoneCode(backend.auth, phone, 'test-captcha');
    const verified = await verifyPhoneCode(backend.auth, phone, '012345');
    assert.equal(sent.showCodeEntry, false);
    assert.equal(verified.verified, false);
    assert.equal(sent.message, verified.message);
    assert.match(verified.message, /حد المحاولات/);
    assert.equal(backend.requests.length, 2);
  }
});

test('expired OTP and service failure have different feedback and neither authenticates', async () => {
  const expired = await verifyPhoneCode(provider(403, { code: 'otp_expired', msg: 'private detail' }).auth, phone, '012345');
  assert.equal(expired.verified, false);
  assert.match(expired.message, /الرمز غير صحيح أو انتهت صلاحيته/);
  for (const [status, code] of [[503, 'unexpected_failure'], [401, 'bad_jwt'], [400, 'unknown_future_error']] as const) {
    const result = await verifyPhoneCode(provider(status, { code, msg: 'private detail' }).auth, phone, '012345');
    assert.equal(result.verified, false);
    assert.notEqual(result.message, expired.message);
    assert.equal(result.message.includes('private detail'), false);
  }
});

test('network failures returned by the SDK or thrown cannot advance either OTP step', async () => {
  const base = provider(200, {}).auth;
  const networkError = new AuthRetryableFetchError('private transport detail', 0);
  const returned = {
    signInWithOtp: async () => ({ data: { user: null, session: null }, error: networkError }),
    verifyOtp: async () => ({ data: { user: null, session: null }, error: networkError }),
  } satisfies Pick<typeof base, 'signInWithOtp' | 'verifyOtp'>;
  const thrown = {
    signInWithOtp: async () => { throw new Error('private transport detail'); },
    verifyOtp: async () => { throw new Error('private transport detail'); },
  } satisfies Pick<typeof base, 'signInWithOtp' | 'verifyOtp'>;
  for (const auth of [returned, thrown]) {
    const sent = await requestPhoneCode(auth, phone, 'test-captcha');
    const verified = await verifyPhoneCode(auth, phone, '012345');
    assert.equal(sent.showCodeEntry, false);
    assert.equal(verified.verified, false);
    assert.equal(sent.message.includes('private transport detail'), false);
    assert.equal(verified.message.includes('private transport detail'), false);
  }
});

test('a successful verification response without a session does not allow navigation', async () => {
  for (const body of [{}, { user: { id: '11111111-1111-4111-8111-111111111111' } }]) {
    assert.equal((await verifyPhoneCode(provider(200, body).auth, phone, '012345')).verified, false);
  }
});

test('only a session-bearing verification response completes phone sign-in', async () => {
  const backend = provider(200, {
    access_token: 'synthetic-test-token', refresh_token: 'synthetic-test-refresh', token_type: 'bearer', expires_in: 3600,
    user: { id: '11111111-1111-4111-8111-111111111111', phone },
  });
  const result = await verifyPhoneCode(backend.auth, phone, '012345');
  assert.equal(result.verified, true);
  assert.deepEqual(backend.requests, [{
    url: 'https://phone-auth.invalid/auth/v1/verify', method: 'POST',
    body: { phone, token: '012345', type: 'sms', gotrue_meta_security: {} },
  }]);
});
