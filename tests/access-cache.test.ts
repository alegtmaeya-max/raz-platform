import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// One page asks "who is the caller" from the layout, the page, the data loaders and the panels inside it.
// React's cache() answers all of them with one lookup, and only within that single server render.
const server = readFileSync(new URL('../src/lib/access/server.ts', import.meta.url), 'utf8');

test('the access lookup is memoized for one server render', () => {
  assert.match(server, /import \{ cache \} from 'react';/);
  assert.match(server, /export const readAccess = cache\(async \(\): Promise<AccessResult> =>/);
});

test('the access result is never kept across requests or visitors', () => {
  assert.doesNotMatch(server, /unstable_cache|'use cache'|cacheLife|revalidate/);
});
