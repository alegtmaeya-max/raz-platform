import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVerificationCode, securityReasonError, staffEmailError, verificationCodeError } from '../src/lib/auth-field-validation';
import { validChangeInput } from '../src/lib/access/types';
import { normalizeSaudiMobile } from '../src/lib/rules';

test('inline security-reason feedback agrees with the existing server guard at every boundary', () => {
  for (const reason of ['', '        ', 'abcdefg', 'abcdefgh', ' a reason ', 'a'.repeat(500), 'a'.repeat(501), `  ${'a'.repeat(500)}  `]) {
    const form = new FormData();
    form.set('user_id', '11111111-1111-4111-8111-111111111111');
    form.set('reason', reason);
    assert.equal(securityReasonError(reason) === null, validChangeInput(form) !== null, `length ${reason.length}`);
  }
});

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

test('phone feedback uses the existing Saudi mobile normalizer including localized digits', () => {
  for (const phone of ['٠٥٠١٢٣٤٥٦٧', '۰۵۰۱۲۳۴۵۶۷', '050 123 4567', '+966501234567', '966501234567']) assert.equal(normalizeSaudiMobile(phone), '+966501234567');
  for (const phone of ['050', '+966401234567', '+971501234567', '05012345678', '050123456a']) assert.equal(normalizeSaudiMobile(phone), null);
});
