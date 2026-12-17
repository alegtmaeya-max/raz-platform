import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDefinitivelyInvalidSession, parseAccessContext, staffAccessDecision, validChangeInput, type AccessContext } from '../src/lib/access/types';

const admin: AccessContext = {
  user_id: '00000000-0000-4000-8000-000000000001', status: 'active', session_valid: true,
  role_labels: {}, permissions: [], roles: ['system_admin'], aal: 'aal2', staff_verified: true, mfa_recent: true,
};

test('only definitive session rejection permits local cleanup; provider outages and bans do not imply revocation', () => {
  for (const error of [{ name: 'AuthSessionMissingError' }, { code: 'bad_jwt' }, { code: 'user_not_found' }]) assert.equal(isDefinitivelyInvalidSession(error), true);
  for (const error of [null, {}, { name: 'AuthRetryableFetchError' }, { code: 'user_banned' }, { code: 'unexpected_failure' }]) assert.equal(isDefinitivelyInvalidSession(error), false);
});

test('staff guard requires independent identity, session, role and verified work email (password only)', () => {
  assert.equal(staffAccessDecision(null), 'login');
  assert.equal(staffAccessDecision({ ...admin, session_valid: false }), 'login');
  assert.equal(staffAccessDecision({ ...admin, status: 'disabled' }), 'disabled');
  assert.equal(staffAccessDecision({ ...admin, roles: [] }), 'forbidden');
  // Owner decision 2026-11-15: a password (aal1) session is a full staff session.
  assert.equal(staffAccessDecision({ ...admin, aal: 'aal1' }, 'system_admin'), 'allow');
  assert.equal(staffAccessDecision({ ...admin, staff_verified: false }), 'forbidden');
  assert.equal(staffAccessDecision(admin, 'system_admin'), 'allow');
});

test('a staff role or MFA alone never gives system administrator access', () => {
  for (const role of ['training_admin', 'trainer', 'finance', 'support'] as const) {
    assert.equal(staffAccessDecision({ ...admin, roles: [role] }, 'system_admin'), 'forbidden');
  }
  assert.equal(staffAccessDecision({ ...admin, roles: ['finance', 'trainer'] }, 'system_admin'), 'forbidden');
  assert.equal(staffAccessDecision({ ...admin, roles: ['system_admin', 'trainer'] }, 'trainer'), 'allow');
  assert.equal(staffAccessDecision({ ...admin, mfa_recent: false }, 'system_admin', true), 'reauth');
  assert.equal(staffAccessDecision({ ...admin, mfa_recent: false }, 'system_admin'), 'allow');
});

test('malformed or expanded authorization responses fail closed', () => {
  assert.deepEqual(parseAccessContext(admin), { ...admin, must_change_password: false });
  for (const value of [null, [], {}, { ...admin, roles: ['Owner Role'] }, { ...admin, roles: 'system_admin' },
    { ...admin, session_valid: 'true' }, { ...admin, mfa_recent: undefined }, { ...admin, user_id: null }]) {
    assert.equal(parseAccessContext(value), null);
  }
});

test('administrative changes require an explicit UUID and no longer a reason', () => {
  const form = new FormData();
  form.set('user_id', admin.user_id); form.set('reason', '  نقل مهام الموظف  ');
  assert.deepEqual(validChangeInput(form), { userId: admin.user_id });
  form.delete('reason'); assert.deepEqual(validChangeInput(form), { userId: admin.user_id });
  form.set('reason', 'سبب معتمد'); form.set('user_id', 'someone@example.com');
  assert.equal(validChangeInput(form), null);
});

test('an archived account is read as a valid context and is refused everywhere a disabled one is', () => {
  const archived = parseAccessContext({ ...admin, status: 'archived' });
  assert.equal(archived?.status, 'archived');
  assert.equal(staffAccessDecision(archived, 'system_admin'), 'disabled');
  assert.equal(parseAccessContext({ ...admin, status: 'deleted' }), null);
});
