import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCoursePageExtras } from '../src/lib/course-page-data';
import { courseAdvice } from '../src/lib/training/publication';

const read = (path: string) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ID = '3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f607';

test('the page extras are parsed defensively: bad rows are dropped, never shown', () => {
  const good = parseCoursePageExtras({ faq: [{ q: 'Question one?', a: 'Answer one.' }], descriptions: { [ID]: ' Intro ok ' }, certificate: { attendance_bps: 8000, assessments: true, assignments: false } });
  assert.deepEqual(good, { faq: [{ q: 'Question one?', a: 'Answer one.' }], descriptions: { [ID]: 'Intro ok' }, certificate: { attendance_bps: 8000, assessments: true, assignments: false } });
  const bad = parseCoursePageExtras({ faq: [{ q: 'ab', a: 'x' }, { q: 'Fine question', a: 5 }, null, 'text', { q: 'Fine question', a: 'x'.repeat(1001) }],
    descriptions: { 'not-an-id': 'text here', [ID]: 'ab' }, certificate: { attendance_bps: 12000, assessments: true, assignments: false } });
  assert.deepEqual(bad, { faq: [], descriptions: {}, certificate: null });
  assert.equal(parseCoursePageExtras(null), null);
  assert.equal(parseCoursePageExtras([]), null);
  assert.equal(parseCoursePageExtras('x'), null);
  assert.equal(parseCoursePageExtras({ faq: new Array(20).fill({ q: 'Fine question', a: 'Fine answer' }) })!.faq.length, 8);
  assert.deepEqual(parseCoursePageExtras({ faq: 'nope', certificate: { attendance_bps: 7500.5, assessments: false, assignments: false } }), { faq: [], descriptions: {}, certificate: null });
});

test('advice on the learning outcomes never blocks: 4 to 6 is quiet, fewer or more is a note', () => {
  const outcomes = (n: number, blanks = 0) => ({ outcomes: [...Array.from({ length: n }, (_, i) => `Outcome ${i + 1}`), ...new Array(blanks).fill('  ')] });
  for (const n of [4, 5, 6]) assert.deepEqual(courseAdvice(outcomes(n)), []);
  assert.deepEqual(courseAdvice(outcomes(0)), [], 'none at all is the blocking check, not advice');
  assert.match(courseAdvice(outcomes(1))[0], /1 من البنود/);
  assert.match(courseAdvice(outcomes(3, 2))[0], /3 من البنود/, 'blank lines do not count');
  assert.match(courseAdvice(outcomes(8))[0], /8 بندًا/);
});

test('the public course page uses the new sections, keeps a fallback, and no longer states a lower attendance than the rule', () => {
  const page = read('src/app/courses/[slug]/page.tsx');
  assert.match(page, /loadCoursePageExtras\(course\.slug, selected\?\.id \?\? null\)/);
  assert.match(page, /<FaqSection items=\{page\.faq\} \/>/);
  assert.match(page, /id="certificate-heading"/); assert.match(page, /id="faq-heading"/);
  assert.match(page, /fallbackCertificate\(selected\)/, 'until the migration is applied the page still states the batch threshold');
  assert.doesNotMatch(page, /متى أحصل على الشهادة/, 'the old collapsible took only the batch threshold');
  assert.match(page, /descriptions\[session\.id\]/);
});

test('the editors: FAQ and session description actions require the training permission and the admin pages mount them', () => {
  const actions = read('src/lib/training/content-actions.ts');
  assert.equal((actions.match(/requireStaff\('training\.manage'\)/g) ?? []).length, 2);
  assert.ok(actions.indexOf("requireStaff('training.manage')") < actions.indexOf("rpc('course_set_faq'"));
  assert.match(actions, /أكمل السؤال والجواب معًا/);
  assert.match(read('src/app/admin/training/courses/[id]/page.tsx'), /<FaqPanel /);
  assert.match(read('src/app/admin/training/offerings/[id]/page.tsx'), /<SessionDescription /);
  assert.match(read('src/app/admin/training/offerings/[id]/page.tsx'), /advice=\{courseAdvice\(course\)\}/);
});

test('polish guards: RTL-safe chips, no glyph icons, new spacing stays on the 4px grid', () => {
  const css = read('src/components/catalog.module.css'), cover = read('src/components/course-cover.css');
  assert.doesNotMatch(css.match(/\.chips li\{[^}]*\}/)![0], /padding:[^;]*\d/, 'chip padding is logical (padding-inline), never a physical four-value shorthand');
  assert.match(css, /\.chips li\{[^}]*padding-inline:\.75rem \.5rem/);
  assert.doesNotMatch(read('src/components/course-cover.tsx'), /★/, 'the rating mark is an SVG, not a text glyph');
  assert.doesNotMatch(css + cover, /transition:\s*all|transition:all/);
  assert.match(read('src/components/catalog-filters.tsx'), /<bdi>\{chip\.label\}<\/bdi>/, 'typed search text is direction-isolated');
  for (const odd of ['.35rem', '.9rem', '.85rem', '.6rem']) assert.ok(!cover.includes(odd), `cover css keeps ${odd} off the grid`);
});
