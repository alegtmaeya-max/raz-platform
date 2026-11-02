import test from 'node:test';
import assert from 'node:assert/strict';
import { accountSearchHref, parseAccountSearch } from '../src/lib/access/account-search';

test('account search bounds server inputs and ignores ambiguous or malformed page parameters', () => {
  assert.deepEqual(parseAccountSearch({}), { q: '', page: 1, pageSize: 25 });
  assert.deepEqual(parseAccountSearch({ q: '  عبدالله  ', page: '3' }), { q: 'عبدالله', page: 3, pageSize: 25 });
  assert.equal(parseAccountSearch({ q: 'س'.repeat(300) }).q.length, 160);
  for (const page of ['0', '-1', '1.5', '2e3', '3x', '100001', '9999999999999999999', 'Infinity', ' 2 ']) {
    assert.equal(parseAccountSearch({ page }).page, 1, page);
  }
  assert.equal(parseAccountSearch({ page: '100000' }).page, 100000);
  assert.deepEqual(parseAccountSearch({ q: ['a', 'b'], page: ['1', '2'] }), { q: '', page: 1, pageSize: 25 });
});

test('account pagination preserves Arabic and literal query characters without creating extra URL parameters', () => {
  const q = 'عبدالله + بريد_%\\?page=90&role=admin';
  const url = new URL(accountSearchHref(q, 3), 'https://example.test');
  assert.equal(url.pathname, '/admin/accounts');
  assert.equal(url.searchParams.get('q'), q);
  assert.equal(url.searchParams.get('page'), '3');
  assert.equal(url.searchParams.has('role'), false);
  assert.equal(accountSearchHref(''), '/admin/accounts');
  assert.equal(new URL(accountSearchHref(q), url).searchParams.has('page'), false);
});
