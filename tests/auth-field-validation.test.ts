import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVerificationCode, staffEmailError } from '../src/lib/auth-field-validation';

test('verification codes accept Arabic and Persian digits without silently removing invalid characters', () => {
  assert.equal(normalizeVerificationCode(' ٠١٢ ۳۴۵ '), '012345');
  assert.equal(normalizeVerificationCode('12-3a'), '12-3a');
});

test('email feedback checks syntax without restricting staff email domains', () => {
  for (const email of ['person@example.com', 'person+team@example.org', 'user@internal', ' name@example.com ']) assert.equal(staffEmailError(email), null);
  for (const email of ['', 'person', 'person@', '@example.com', 'person name@example.com', 'person@example..com', `${'a'.repeat(255)}@example.com`]) assert.ok(staffEmailError(email));
});
