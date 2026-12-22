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

import { personLinks, trainerViewLinks } from '../src/lib/access/navigation';

test('a person has a progress tab and an account tab, each behind its own permission; staff-only accounts have no learner page', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  assert.deepEqual(personLinks(ctx(['system_admin']), true, id).map(l => l.href), [`/admin/learners/${id}`, `/admin/users/${id}`]);
  assert.deepEqual(personLinks(ctx(['system_admin']), true, id, false).map(l => l.href), [`/admin/users/${id}`]);
  assert.deepEqual(personLinks(ctx(['x'], ['registrations.manage']), true, id).map(l => l.href), [`/admin/learners/${id}`]);
  assert.deepEqual(personLinks(ctx(['x'], ['users.view']), false, id).map(l => l.href), [`/admin/users/${id}`]);
});

test('trainer tabs need the training permission', () => {
  assert.deepEqual(trainerViewLinks(ctx(['x'], ['training.manage'])).map(l => l.href), ['/admin/training/trainers', '/admin/reports/trainers']);
  assert.deepEqual(trainerViewLinks(ctx(['x'], ['users.view'])), []);
});

test('the trainee list of users sends people who may open «المتدربون» there, but keeps role and status filters on the users page', () => {
  const src = readFileSync(new URL('../src/app/admin/users/page.tsx', import.meta.url), 'utf8');
  assert.match(src, /search\.kind === 'trainee' && !search\.role && search\.status === 'all' && learnerViewLinks\(context, productModulesEnabled\(\)\)\.length > 0\) redirect\(/);
  for (const page of ['users/[id]', 'learners/[id]']) assert.match(readFileSync(new URL(`../src/app/admin/${page}/page.tsx`, import.meta.url), 'utf8'), /<SectionTabs label="ملف الشخص"/);
  assert.match(readFileSync(new URL('../src/app/admin/training/trainers/page.tsx', import.meta.url), 'utf8'), /<SectionTabs label="المدربون" tabs=\{trainerViewLinks\(context\)\}/);
});
