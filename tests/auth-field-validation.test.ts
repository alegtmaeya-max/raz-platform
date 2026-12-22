import test from 'node:test';
import assert from 'node:assert/strict';
import { staffEmailError } from '../src/lib/auth-field-validation';

test('email feedback checks syntax without restricting staff email domains', () => {
  for (const email of ['person@example.com', 'person+team@example.org', 'user@internal', ' name@example.com ']) assert.equal(staffEmailError(email), null);
  for (const email of ['', 'person', 'person@', '@example.com', 'person name@example.com', 'person@example..com', `${'a'.repeat(255)}@example.com`]) assert.ok(staffEmailError(email));
});
