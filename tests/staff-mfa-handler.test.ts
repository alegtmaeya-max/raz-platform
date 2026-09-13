import assert from 'node:assert/strict';
import test from 'node:test';
import { createStaffMfaHandler } from '../supabase/functions/_shared/staff-mfa-handler';

const user = '11111111-1111-4111-8111-111111111111';
const sid = '22222222-2222-4222-8222-222222222222';
const factor = '33333333-3333-4333-8333-333333333333';
const ticket = '44444444-4444-4444-8444-444444444444';
const jwt = (values: Record<string, unknown>) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify(values)).toString('base64url')}.c2ln`;
const original = jwt({ sub: user, session_id: sid, aal: 'aal1' });
const elevated = jwt({ sub: user, session_id: sid, aal: 'aal2', amr: [{ method: 'totp', timestamp: 1700000000 }] });
const config = { url: 'https://fixture.invalid', publicKey: 'public-fixture', secretKey: 'server-fixture' };
const request = (body: unknown = { factorId: factor, code: '012345' }, token = original) => new Request('https://broker.invalid', {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
type Reply = { status?: number; body: unknown };
function backend(overrides: Record<string, Reply> = {}) {
  const calls: { path: string; authorization: string | null; key: string | null; body: unknown }[] = [];
  const responses: Record<string, Reply> = {
    '/auth/v1/user': { body: { id: user } },
    '/rest/v1/rpc/access_context': { body: { user_id: user, session_valid: true, status: 'active' } },
    '/rest/v1/rpc/staff_mfa_begin': { body: ticket },
    [`/auth/v1/factors/${factor}/challenge`]: { body: { id: ticket } },
    [`/auth/v1/factors/${factor}/verify`]: { body: { access_token: elevated, refresh_token: 'private-refresh-fixture', user: { id: user } } },
    '/rest/v1/rpc/staff_mfa_finish': { body: true },
    '/rest/v1/rpc/staff_mfa_abort': { body: null },
    ...overrides,
  };
  const handler = createStaffMfaHandler(config, async (url, init) => {
    assert.equal(new URL(String(url)).origin, config.url);
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.ok(init?.signal);
    const path = new URL(String(url)).pathname;
    const headers = new Headers(init?.headers);
    calls.push({ path, authorization: headers.get('authorization'), key: headers.get('apikey'), body: init?.body ? JSON.parse(String(init.body)) : null });
    assert.ok(responses[path], 'No unexpected upstream destination');
    return new Response(JSON.stringify(responses[path].body), { status: responses[path].status ?? 200 });
  });
  return { handler, calls };
}

test('broker authenticates and checks current account before using its server credential', async () => {
  const api = backend();
  const reply = await api.handler(request());
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get('cache-control'), 'no-store');
  const body = await reply.json();
  assert.equal(body.access_token, elevated);
  assert.deepEqual(api.calls.map(item => item.path), [
    '/auth/v1/user', '/rest/v1/rpc/access_context', '/rest/v1/rpc/staff_mfa_begin',
    `/auth/v1/factors/${factor}/challenge`, `/auth/v1/factors/${factor}/verify`, '/rest/v1/rpc/staff_mfa_finish',
  ]);
  for (const call of api.calls) {
    const privileged = call.path.includes('/staff_mfa_');
    assert.equal(call.key, privileged ? config.secretKey : config.publicKey);
    assert.equal(call.authorization, `Bearer ${privileged ? config.secretKey : original}`);
  }
  assert.deepEqual(api.calls[2].body, { subject: user, target_session: sid, target_factor: factor, original_mfa_epoch: null });
  assert.deepEqual(api.calls[5].body, { ticket, verified_code: '012345', verified_epoch: 1700000000 });
});

test('invalid input and unsupported methods cannot reach any upstream service', async () => {
  const api = backend();
  for (const body of [null, [], {}, { factorId: factor, code: '12345' }, { factorId: factor, code: '١٢٣٤٥٦' },
    { factorId: '../user', code: '012345' }, { factorId: factor, code: '012345', subject: user }]) {
    assert.equal((await api.handler(request(body))).status, 400);
  }
  assert.equal((await api.handler(request({ code: 'x'.repeat(600) }))).status, 413);
  assert.equal((await api.handler(request(undefined, 'invalid'))).status, 401);
  assert.equal((await api.handler(new Request('https://broker.invalid'))).status, 405);
  assert.equal((await api.handler(new Request('https://broker.invalid', { method: 'OPTIONS' }))).status, 204);
  assert.equal(api.calls.length, 0);
});

test('unverified, forged, revoked and mismatched identities never reserve a privileged attempt', async () => {
  const overrides: Record<string, Reply>[] = [
    { '/auth/v1/user': { status: 401, body: { message: 'private-detail' } } },
    { '/auth/v1/user': { body: { id: factor } } },
    { '/rest/v1/rpc/access_context': { body: { user_id: user, session_valid: false, status: 'active' } } },
    { '/rest/v1/rpc/access_context': { body: { user_id: user, session_valid: true, status: 'disabled' } } },
  ];
  for (const override of overrides) {
    const api = backend(override);
    const reply = await api.handler(request());
    assert.equal(reply.status, 401);
    assert.equal(api.calls.some(item => item.key === config.secretKey), false);
    assert.equal((await reply.text()).includes('private-detail'), false);
  }
  const api = backend();
  assert.equal((await api.handler(request(undefined, jwt({ sub: factor, session_id: sid })))).status, 401);
  assert.equal(api.calls.length, 2);
});

test('provider success is withheld until atomic SQL confirmation succeeds and failures abort the lease', async () => {
  for (const [status, code, expected] of [[409, 'PT409', 409], [429, 'PT429', 429], [403, '42501', 403], [500, 'XX000', 503]] as const) {
    const api = backend({ '/rest/v1/rpc/staff_mfa_finish': { status, body: { code, message: 'private-detail' } } });
    const reply = await api.handler(request());
    assert.equal(reply.status, expected);
    const body = await reply.text();
    for (const value of ['access_token', 'refresh_token', elevated, '012345', 'private-detail', config.secretKey]) assert.equal(body.includes(value), false);
    assert.equal(api.calls.at(-1)?.path, '/rest/v1/rpc/staff_mfa_abort');
  }
  const api = backend({ '/rest/v1/rpc/staff_mfa_begin': { status: 429, body: { code: 'PT429' } } });
  assert.equal((await api.handler(request())).status, 429);
  assert.equal(api.calls.length, 3);
});

test('mismatched Auth elevation, missing TOTP and ambiguous method timestamps cannot be confirmed', async () => {
  for (const values of [
    { sub: user, session_id: factor, aal: 'aal2', amr: [{ method: 'totp', timestamp: 1 }] },
    { sub: user, session_id: sid, aal: 'aal1', amr: [{ method: 'totp', timestamp: 1 }] },
    { sub: user, session_id: sid, aal: 'aal2', amr: [{ method: 'password', timestamp: 1 }] },
    { sub: user, session_id: sid, aal: 'aal2', amr: [{ method: 'totp', timestamp: '1' }] },
    { sub: user, session_id: sid, aal: 'aal2', amr: [{ method: 'totp', timestamp: 1 }, { method: 'totp', timestamp: 2 }] },
  ]) {
    const api = backend({ [`/auth/v1/factors/${factor}/verify`]: { body: { access_token: jwt(values), refresh_token: 'private-refresh-fixture', user: { id: user } } } });
    assert.equal((await api.handler(request())).status, 503);
    assert.equal(api.calls.some(item => item.path.endsWith('/staff_mfa_finish')), false);
    assert.equal(api.calls.at(-1)?.path, '/rest/v1/rpc/staff_mfa_abort');
  }
});

test('an indefinitely stalled request body is cancelled without contacting Auth', async () => {
  const api = backend();
  let cancelled = false;
  const stream = new ReadableStream({ cancel() { cancelled = true; } });
  const input = new Request('https://broker.invalid', { method: 'POST', headers: request().headers,
    body: stream, duplex: 'half' } as RequestInit);
  const reply = await api.handler(input);
  assert.equal(reply.status, 408);
  assert.equal(cancelled, true);
  assert.equal(api.calls.length, 0);
});
