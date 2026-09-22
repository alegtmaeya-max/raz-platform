import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { accountChangeConfirmation, accountRoleSelectionComplete } from '../src/lib/access/account-change-confirmation';

test('account access changes require an explicit confirmation in both directions', () => {
  assert.match(accountChangeConfirmation('role', true, 'true', 'مدير النظام') ?? '', /منح دور «مدير النظام»/);
  assert.match(accountChangeConfirmation('role', true, 'false', 'مدير النظام') ?? '', /سحب دور «مدير النظام»/);
  assert.match(accountChangeConfirmation('status', true) ?? '', /يُوقف الحساب/);
  assert.match(accountChangeConfirmation('status', false) ?? '', /سيُعاد تفعيل الحساب/);
  assert.match(accountChangeConfirmation('status', false) ?? '', /أدواره الحالية/);
  assert.match(accountChangeConfirmation('sessions', true) ?? '', /تسجيل الدخول مجددًا/);
});

test('role changes require an intentional role and action selection', () => {
  assert.equal(accountRoleSelectionComplete('', ''), false);
  assert.equal(accountRoleSelectionComplete('system_admin', ''), false);
  assert.equal(accountRoleSelectionComplete('', 'false'), false);
  assert.equal(accountRoleSelectionComplete('system_admin', 'invalid'), false);
  assert.equal(accountRoleSelectionComplete('system_admin', 'true'), true);
  assert.equal(accountRoleSelectionComplete('system_admin', 'false'), true);

  const controls = readFileSync(new URL('../src/components/account-controls.tsx', import.meta.url), 'utf8');
  assert.match(controls, /<option value="">اختر الدور<\/option>/);
  assert.match(controls, /!accountRoleSelectionComplete\(role, roleAction\)/);
});

test('incomplete role selections do not fabricate a confirmation', () => {
  assert.equal(accountChangeConfirmation('role', true, ''), null);
});
