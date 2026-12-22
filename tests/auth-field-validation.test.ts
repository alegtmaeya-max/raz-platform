import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVerificationCode, staffEmailError, verificationCodeError } from '../src/lib/auth-field-validation';

test('verification codes accept Arabic and Persian digits without silently removing invalid characters', () => {
  assert.equal(normalizeVerificationCode(' ٠١٢ ۳۴۵ '), '012345');
  assert.equal(verificationCodeError(' ٠١٢ ۳۴۵ ', 'totp'), null);
  for (const input of ['12345', '1234567', '12345a', '123-456', '']) assert.ok(verificationCodeError(input, 'totp'));
  assert.equal(verificationCodeError('012345', 'totp'), null);
});

test('SMS field validation keeps the existing six-to-ten-digit contract', () => {
  for (let length = 0; length <= 12; length += 1) {
    assert.equal(verificationCodeError('0'.repeat(length), 'sms') === null, length >= 6 && length <= 10);
  }
  assert.ok(verificationCodeError('123456x', 'sms'));
});

test('email feedback checks syntax without restricting staff email domains', () => {
  for (const email of ['person@example.com', 'person+team@example.org', 'user@internal', ' name@example.com ']) assert.equal(staffEmailError(email), null);
  for (const email of ['', 'person', 'person@', '@example.com', 'person name@example.com', 'person@example..com', `${'a'.repeat(255)}@example.com`]) assert.ok(staffEmailError(email));
});
