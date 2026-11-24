import assert from 'node:assert/strict';
import test from 'node:test';
import { cooldownLeftMs, loginPathFor, portalOf, readRecoveryLink, recoveryRequestError, resetRedirectUrl, resetUpdateError, RECOVERY_COOLDOWN_MS } from '../src/lib/password-recovery';

test('portal defaults to learner and only accepts staff explicitly', () => {
  assert.equal(portalOf('staff'), 'staff');
  assert.equal(portalOf('admin'), 'learner');
  assert.equal(portalOf(undefined), 'learner');
  assert.equal(loginPathFor('staff'), '/staff/access');
  assert.equal(loginPathFor('learner'), '/access');
});

test('redirect target is same-origin reset page with the portal', () => {
  assert.equal(resetRedirectUrl('https://a.sa', 'staff'), 'https://a.sa/reset-password?portal=staff');
});

test('cooldown blocks repeated requests for a minute', () => {
  assert.equal(cooldownLeftMs(null, 1000), 0);
  assert.equal(cooldownLeftMs(1000, 1000 + 10_000), RECOVERY_COOLDOWN_MS - 10_000);
  assert.equal(cooldownLeftMs(1000, 1000 + RECOVERY_COOLDOWN_MS), 0);
});

test('recovery link parsing handles code, token hash and expired links', () => {
  assert.deepEqual(readRecoveryLink('?portal=staff&code=abc', ''), { kind: 'code', code: 'abc' });
  assert.deepEqual(readRecoveryLink('?token_hash=h&type=recovery', ''), { kind: 'token', tokenHash: 'h' });
  assert.deepEqual(readRecoveryLink('?token_hash=h&type=signup', ''), { kind: 'none' });
  assert.deepEqual(readRecoveryLink('', '#error=access_denied&error_code=otp_expired'), { kind: 'error' });
  assert.deepEqual(readRecoveryLink('?error=access_denied', ''), { kind: 'error' });
  assert.deepEqual(readRecoveryLink('', ''), { kind: 'none' });
  assert.deepEqual(readRecoveryLink(`?code=${'x'.repeat(600)}`, ''), { kind: 'none' });
});

test('request errors never reveal whether an account exists', () => {
  assert.equal(recoveryRequestError(400), null);
  assert.equal(recoveryRequestError(404), null);
  assert.equal(recoveryRequestError(undefined), null);
  assert.ok(recoveryRequestError(429));
  assert.ok(recoveryRequestError(503));
});

test('reset update errors map to Arabic guidance', () => {
  assert.match(resetUpdateError(429, ''), /محاولات/);
  assert.match(resetUpdateError(422, 'New password should be different from the old password.'), /مختلفة/);
  assert.match(resetUpdateError(401, 'Auth session missing!'), /صلاحية/);
});
