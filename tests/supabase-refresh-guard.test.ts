import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GoTrueClient } from '@supabase/auth-js';
import { isRefreshRequest, refuseRefresh } from '../src/lib/supabase/refresh-guard';

const authUrl = 'http://127.0.0.1:1/auth/v1';
const refreshUrl = `${authUrl}/token?grant_type=refresh_token`;

test('the guard refuses only refresh-token requests and never reaches the network for them', async () => {
  const seen: string[] = [];
  const guarded = refuseRefresh(async input => { seen.push(String(input)); return new Response('{}', { status: 200 }); });
  assert.equal(isRefreshRequest(refreshUrl), true);
  assert.equal(isRefreshRequest(`${authUrl}/token?grant_type=password`), false);
  assert.equal(isRefreshRequest(`${authUrl}/user`), false);
  const refused = await guarded(refreshUrl, { method: 'POST' });
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).error_code, 'refresh_refused_outside_proxy');
  assert.equal((await guarded(`${authUrl}/user`)).status, 200);
  assert.deepEqual(seen, [`${authUrl}/user`]);
});

function clientWith(session: object | null, fetchSpy: typeof fetch) {
  const store = new Map<string, string>(session ? [['sb-test-auth-token', JSON.stringify(session)]] : []);
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
  return { store, auth: new GoTrueClient({ url: authUrl, headers: { apikey: 'test' }, storageKey: 'sb-test-auth-token', storage, autoRefreshToken: false, persistSession: true, detectSessionInUrl: false, fetch: fetchSpy }) };
}
const sessionFor = (secondsLeft: number) => ({ access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: secondsLeft,
  expires_at: Math.floor(Date.now() / 1000) + secondsLeft, user: { id: 'u', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } });

// This pins the behaviour the server relies on, so an auth-js upgrade that changes it fails here instead of in the browser job.
test('with refresh refused, a token inside the 90 s margin is still used and the stored session is untouched', async () => {
  let network = 0;
  const { auth, store } = clientWith(sessionFor(60), refuseRefresh(async () => { network++; return new Response('{}'); }));
  const { data, error } = await auth.getSession();
  assert.equal(error, null);
  assert.equal(data.session?.refresh_token, 'r');
  assert.equal(network, 0, 'no request may leave the server for a refresh');
  assert.equal(JSON.parse(store.get('sb-test-auth-token')!).refresh_token, 'r');
});

test('with refresh refused, a really expired token gives no session instead of rotating anything', async () => {
  let network = 0;
  const { auth } = clientWith(sessionFor(-5), refuseRefresh(async () => { network++; return new Response('{}'); }));
  const { data } = await auth.getSession();
  assert.equal(data.session, null);
  assert.equal(network, 0);
});
