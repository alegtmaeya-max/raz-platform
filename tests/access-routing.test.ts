import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { accountExitPath } from '../src/lib/access/types';

test('account exit returns each identity to the correct sign-in journey', () => {
  assert.equal(accountExitPath(null), '/access');
  assert.equal(accountExitPath({ roles: [] }), '/access');
  assert.equal(accountExitPath({ roles: ['trainer'] }), '/staff/access');
  assert.equal(accountExitPath({ roles: ['training_admin'] }), '/staff/access');
});

test('shared sign-out resolves the destination before revoking the current session', () => {
  const source = readFileSync(new URL('../src/lib/access/actions.ts', import.meta.url), 'utf8');
  const read = source.indexOf('await readAccess()');
  const resolve = source.indexOf('accountExitPath(');
  const revoke = source.indexOf('await endCurrentSession()');
  const navigate = source.indexOf('redirect(destination)');
  assert.ok(read >= 0 && resolve > read && revoke > resolve && navigate > revoke);
});
