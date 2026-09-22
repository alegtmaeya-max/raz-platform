import test from 'node:test';
import assert from 'node:assert/strict';
import { accountChangeConfirmation } from '../src/lib/access/account-change-confirmation';

test('destructive account changes require an explicit confirmation', () => {
  assert.match(accountChangeConfirmation('role', true, 'false') ?? '', /سحب الدور/);
  assert.match(accountChangeConfirmation('status', true) ?? '', /يُوقف الحساب/);
  assert.match(accountChangeConfirmation('sessions', true) ?? '', /تسجيل الدخول مجددًا/);
});

test('non-destructive account changes do not add an unnecessary confirmation', () => {
  assert.equal(accountChangeConfirmation('role', true, 'true'), null);
  assert.equal(accountChangeConfirmation('status', false), null);
  assert.equal(accountChangeConfirmation('role', true, ''), null);
});
