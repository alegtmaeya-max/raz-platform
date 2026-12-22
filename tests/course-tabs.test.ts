import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { availableTabs, parseTab, tabHref } from '../src/lib/learner/course-tabs';

const read = (path: string) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the four sections, in order, and only «الجلسات» without the product modules', () => {
  assert.deepEqual(availableTabs(true).map(tab => tab.key), ['sessions', 'content', 'activities', 'certificate']);
  assert.deepEqual(availableTabs(false).map(tab => tab.key), ['sessions']);
});
test('an unknown, repeated or unavailable tab falls back to the sessions section', () => {
  assert.equal(parseTab('activities', true), 'activities');
  assert.equal(parseTab(['certificate', 'content'], true), 'certificate');
  assert.equal(parseTab('nonsense', true), 'sessions');
  assert.equal(parseTab(undefined, true), 'sessions');
  assert.equal(parseTab('content', false), 'sessions');
  assert.equal(parseTab('__proto__', true), 'sessions');
});
test('addresses: the first section keeps the plain course address', () => {
  assert.equal(tabHref('o1', 'sessions'), '/my-courses/o1');
  assert.equal(tabHref('o1', 'certificate'), '/my-courses/o1?tab=certificate');
});
test('the old learning-space address redirects to the content section and stays hidden when the modules are off', () => {
  const page = read('src/app/my-courses/[id]/learn/page.tsx');
  assert.match(page, /if \(!productModulesEnabled\(\)\) notFound\(\)/);
  assert.match(page, /redirect\(tabHref\(id, 'content'\)\)/);
});
test('the course page opens learning data only on the learning sections and certificate data only on its own', () => {
  const page = read('src/app/my-courses/[id]/page.tsx');
  assert.match(page, /if \(tab === 'sessions'\) return/);
  assert.match(page, /if \(tab === 'certificate'\) \{[\s\S]*learner_dashboard[\s\S]*\}\n\n  const workspace = await readLearning/);
  assert.match(page, /can_edit: false, learners: \[\]/, 'staff tools stay hidden in the learner portal');
});
test('the tab links mark the current section for assistive technology', () => {
  assert.match(read('src/components/learner/course-tabs.tsx'), /aria-current=\{tab\.key === current \? 'page' : undefined\}/);
});
