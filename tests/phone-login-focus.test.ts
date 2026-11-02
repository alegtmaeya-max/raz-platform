import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/components/phone-login.tsx', import.meta.url), 'utf8');

test('phone login moves focus to the OTP field after an accepted request', () => {
  assert.match(source, /if \(recipient\) \{\s*otpInput\.current\?\.focus\(\);/);
  assert.match(source, /<input ref=\{otpInput\}[^>]+id="otp"/);
});

test('changing the phone number restores focus to the phone field', () => {
  assert.match(source, /focusPhoneAfterReset\.current = true; setRecipient\(''\)/);
  assert.match(source, /if \(focusPhoneAfterReset\.current\) \{\s*focusPhoneAfterReset\.current = false;\s*phoneInput\.current\?\.focus\(\);/);
  assert.match(source, /<input ref=\{phoneInput\}[^>]+id="phone"/);
});
