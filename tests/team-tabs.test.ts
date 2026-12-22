import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { teamLinks, learnerViewLinks } from '../src/lib/access/navigation';

const ctx = (roles: string[], permissions: string[] = []) => ({ roles, permissions });

test('team tabs follow the two permissions and never show to someone who may open only one page', () => {
  assert.deepEqual(teamLinks(ctx(['system_admin'])).map(l => l.href), ['/admin/users', '/admin/roles']);
  assert.deepEqual(teamLinks(ctx(['x'], ['users.view'])).map(l => l.href), ['/admin/users']);
  assert.deepEqual(teamLinks(ctx(['x'], ['roles.manage'])).map(l => l.href), ['/admin/roles']);
  assert.deepEqual(teamLinks(ctx(['x'], ['training.manage'])), []);
});

test('learner tabs need the registrations permission and the product modules', () => {
  assert.deepEqual(learnerViewLinks(ctx(['x'], ['registrations.manage']), true).map(l => l.href), ['/admin/learners', '/admin/reports/learners']);
  assert.deepEqual(learnerViewLinks(ctx(['x'], ['registrations.manage']), false), []);
  assert.deepEqual(learnerViewLinks(ctx(['x'], ['support.reply']), true), []);
});

test('the three pages render their tab bar with their own address as the current tab', () => {
  const read = (p: string) => readFileSync(new URL(`../src/app/admin/${p}/page.tsx`, import.meta.url), 'utf8');
  assert.match(read('users'), /<SectionTabs[^>]*tabs=\{teamLinks\(context\)\}[^>]*current="\/admin\/users"/);
  assert.match(read('roles'), /<SectionTabs[^>]*tabs=\{teamLinks\(context\)\}[^>]*current="\/admin\/roles"/);
  assert.match(read('learners'), /<SectionTabs[^>]*learnerViewLinks\(context, productModulesEnabled\(\)\)[^>]*current="\/admin\/learners"/);
});
