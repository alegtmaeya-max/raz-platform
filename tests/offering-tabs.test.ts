import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LEGACY_OFFERING_TABS, OFFERING_TABS, offeringTabRedirect, resolveOfferingTab } from '../src/lib/training/offering-tabs';

// Every tab id the offering page ever accepted. The old page declared them as the `id` of an EditorTabs entry.
const OLD_IDS = ['publish', 'learners', 'attendance', 'activities', 'report', 'materials', 'certificates', 'enrollment-report', 'schedule', 'details'];
// Ids that older links and tests also used.
const OTHER_LEGACY = ['results', 'assessments', 'trainers'];

test('every old ?tab= value redirects to one of the five new tabs', () => {
  for (const old of [...OLD_IDS, ...OTHER_LEGACY]) {
    const resolved = resolveOfferingTab(old);
    assert.ok(resolved.tab && (OFFERING_TABS as readonly string[]).includes(resolved.tab), `${old} → ${resolved.tab}`);
    const kept = (OFFERING_TABS as readonly string[]).includes(old); // «learners» and «certificates» kept their ids
    assert.equal(resolved.redirect, !kept);
    if (!kept) assert.match(offeringTabRedirect('o1', { tab: old }) ?? '', new RegExp(`^/admin/training/offerings/o1\\?tab=${resolved.tab}`));
  }
});

test('the mapping sends each old tab where its content now lives', () => {
  const expect: Record<string, string> = {
    publish: 'overview', details: 'overview', schedule: 'sessions', trainers: 'sessions',
    attendance: 'learners', results: 'learners',
    activities: 'content', assessments: 'content', materials: 'content',
    report: 'certificates', 'enrollment-report': 'certificates',
  };
  for (const [old, tab] of Object.entries(expect)) assert.equal(resolveOfferingTab(old).tab, tab, old);
  assert.deepEqual(Object.keys(LEGACY_OFFERING_TABS).sort(), Object.keys(expect).sort(), 'no old value is left unmapped or unlisted here');
});

test('new ids pass through, unknown ids fall back, focus and the section anchor survive', () => {
  for (const id of OFFERING_TABS) { assert.equal(resolveOfferingTab(id).redirect, false); assert.equal(offeringTabRedirect('o1', { tab: id }), null); }
  assert.equal(offeringTabRedirect('o1', {}), null);
  assert.equal(offeringTabRedirect('o1', { tab: 'nonsense' }), '/admin/training/offerings/o1');
  assert.equal(offeringTabRedirect('o1', { tab: 'details', focus: 'starts_at' }), '/admin/training/offerings/o1?tab=overview&focus=starts_at#details');
  assert.equal(offeringTabRedirect('o1', { tab: 'attendance' }), '/admin/training/offerings/o1?tab=learners#attendance');
  assert.equal(resolveOfferingTab('constructor').redirect, true);
  assert.equal(resolveOfferingTab('constructor').tab, null);
});

test('the page declares only the five new tab ids and each old id in the code is covered', () => {
  const source = fs.readFileSync(path.join('src/app/admin/training/offerings/[id]/page.tsx'), 'utf8');
  const declared = [...source.matchAll(/\{\s*id:\s*'([a-z-]+)'/g)].map(m => m[1]);
  assert.deepEqual([...new Set(declared)].sort(), [...OFFERING_TABS].sort());
  // every ?tab= value used by a link anywhere in src is either new or mapped
  const used = new Set<string>();
  const walk = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    if (!/\.tsx?$/.test(e.name)) return;
    for (const m of fs.readFileSync(p, 'utf8').matchAll(/offerings\/[^'"`\s]*\?tab=([a-z-]+)/g)) used.add(m[1]);
  });
  walk('src');
  for (const id of used) assert.ok((OFFERING_TABS as readonly string[]).includes(id) || LEGACY_OFFERING_TABS[id], `unmapped tab id in a link: ${id}`);
});
