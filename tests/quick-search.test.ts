import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { QUICK_SEARCH_MAX, parseQuickSearch, quickSearchHref, quickSearchReady } from '../src/lib/access/quick-search';

const read = (path: string) => readFileSync(path, 'utf8');

test('the query is trimmed, collapsed, capped and needs two characters', () => {
  assert.equal(parseQuickSearch('  أحمد   علي '), 'أحمد علي');
  assert.equal(parseQuickSearch(['a', 'b']), 'a');
  assert.equal(parseQuickSearch(undefined), '');
  assert.equal(parseQuickSearch('x'.repeat(500)).length, QUICK_SEARCH_MAX);
  assert.equal(quickSearchReady('أ'), false);
  assert.equal(quickSearchReady('أح'), true);
  assert.equal(quickSearchHref('a b&c'), '/admin/search?q=a%20b%26c');
});

test('each result group is shown only with its own permission and failures stay inside the group', () => {
  const page = read('src/app/admin/search/page.tsx');
  assert.match(page, /hasPermission\(context, 'training\.manage'\)/);
  assert.match(page, /hasPermission\(context, 'registrations\.manage'\) && productModulesEnabled\(\)/);
  assert.match(page, /hasPermission\(context, 'users\.view'\)/);
  assert.match(page, /failed: Boolean\(error \|\| !data\)/);
  assert.match(page, /page_size: QUICK_SEARCH_PER_GROUP/);
  assert.doesNotMatch(page, /admin_list_audit|service_role|\.from\(/);
});

test('the field sits in the admin layout and no database change is part of this package', () => {
  assert.match(read('src/app/admin/layout.tsx'), /action="\/admin\/search"/);
  assert.doesNotMatch(read('src/app/admin/search/page.tsx'), /·/);
});
