import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { browseHref, hasActiveFilters, loadCatalogBrowse, readBrowseQuery, upcomingMonths, type BrowseQuery } from '../src/lib/catalog-browse';
import { parseInterests } from '../src/lib/learner/interest-data';

const read = (path: string) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const course = (n: number, next = true) => ({ id: ID(n), slug: `c-${n}`, title: `Course ${n}`, summary: 's', outcomes: [], audience: '', prerequisites: '', category: null,
  next_offering: next ? { id: ID(100 + n), starts_at: '2099-01-01T09:00:00Z', price_halalas: 0, delivery_mode: 'online' } : null });
const payload = (over: Record<string, unknown> = {}) => ({ courses: [course(1)], soon: [course(2, false)], total: 1, has_more: false, categories: [], selected_category: null,
  categories_has_more: false, categories_next_cursor: null, ...over });
const base: BrowseQuery = readBrowseQuery({});

test('the query is read defensively: unknown values fall back, pages are bounded, and the defaults leave the link bare', () => {
  assert.deepEqual(base, { q: '', category: '', categoryCursor: '', delivery: '', month: '', price: '', sort: 'soonest', page: 1 });
  const q = readBrowseQuery({ q: ' x ', delivery: 'hybrid', month: '2099-13', price: 'cheap', sort: 'random', page: '-4' });
  assert.deepEqual({ ...q }, { ...base, q: 'x' });
  assert.equal(readBrowseQuery({ page: '41' }).page, 1);
  assert.equal(readBrowseQuery({ page: '40' }).page, 40);
  assert.equal(readBrowseQuery({ categories_after: 'Bad Slug!' }).categoryCursor, '');
  const full = readBrowseQuery({ q: 'a', category: 'c', delivery: 'in_person', month: '2099-03', price: 'paid', sort: 'newest', page: '2' });
  assert.equal(browseHref(full), '/courses?q=a&category=c&delivery=in_person&month=2099-03&price=paid&sort=newest&page=2');
  assert.equal(browseHref(base), '/courses');
  assert.equal(browseHref(full, { delivery: '', page: 1 }), '/courses?q=a&category=c&month=2099-03&price=paid&sort=newest');
  assert.equal(hasActiveFilters(base), false); assert.equal(hasActiveFilters({ ...base, sort: 'newest' }), true);
});

test('the month choices follow Makkah time and roll over the year', () => {
  assert.deepEqual(upcomingMonths(new Date('2026-12-31T22:00:00Z'), 3), ['2027-01', '2027-02', '2027-03']);
  assert.deepEqual(upcomingMonths(new Date('2026-12-22T10:00:00Z'), 3), ['2026-12', '2027-01', '2027-02']);
});

test('the loader sends the filters as database parameters and offsets the page', async () => {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const result = await loadCatalogBrowse(async (name, args) => { calls.push([name, args]); return { data: payload(), error: null }; },
    { ...base, q: 'x', delivery: 'online', month: '2099-03', price: 'free', sort: 'newest', page: 3 });
  assert.equal(result.state, 'ready');
  assert.deepEqual(calls[0], ['training_catalog_browse', { search_text: 'x', category_slug: '', delivery: 'online', month_filter: '2099-03', price_filter: 'free',
    sort_by: 'newest', page_offset: 24, page_size: 12, category_after_slug: '' }]);
  assert.equal(result.soon.length, 1);
});

test('the loader rejects a malformed answer instead of showing it', async () => {
  for (const bad of [{ courses: [course(1, false)] }, { soon: [course(2, true)] }, { total: -1 }, { has_more: 'yes' }, { courses: 'x' },
    { categories_has_more: true, categories_next_cursor: null }, { courses: [{ ...course(1), id: 'nope' }] }]) {
    const result = await loadCatalogBrowse(async () => ({ data: payload(bad), error: null }), base);
    assert.equal(result.state, 'error', JSON.stringify(bad).slice(0, 60));
    assert.deepEqual([result.courses, result.soon], [[], []]);
  }
  assert.equal((await loadCatalogBrowse(async () => ({ data: null, error: { code: 'XX000' } }), base)).state, 'error');
  assert.equal((await loadCatalogBrowse(null, base)).state, 'unconfigured');
});

test('until the migration is applied the catalog keeps working through the older function', async () => {
  const calls: string[] = [];
  const result = await loadCatalogBrowse(async (name) => {
    calls.push(name);
    if (name === 'training_catalog_browse') return { data: null, error: { code: 'PGRST202' } };
    return { data: { courses: [course(1), course(2, false)], categories: [], selected_category: null, has_more: false, next_cursor: null, categories_has_more: false, categories_next_cursor: null }, error: null };
  }, base);
  assert.deepEqual(calls, ['training_catalog_browse', 'training_catalog_page']);
  assert.equal(result.state, 'ready'); assert.equal(result.courses.length, 2); assert.deepEqual(result.soon, []);
});

test('interest rows are checked before use', () => {
  const ok = { course_id: ID(1), slug: 'a', title: 'T', created_at: '2026-12-22T00:00:00Z', open_offering_id: null };
  assert.equal(parseInterests([ok, { ...ok, course_id: 'x' }, { ...ok, open_offering_id: 5 }, null, 'x']).length, 1);
  assert.deepEqual(parseInterests('nope'), []);
  assert.deepEqual(parseInterests(new Array(31).fill(ok)), []);
});

test('the pages are wired: catalog, course page and my courses use the new pieces and the action asks for a signed-in learner', () => {
  const page = read('src/app/courses/page.tsx');
  assert.match(page, /getCatalogBrowse\(query\)/); assert.match(page, /readMyInterests/);
  assert.match(read('src/app/courses/[slug]/page.tsx'), /<InterestForm /);
  assert.match(read('src/app/my-courses/page.tsx'), /<WaitingCourses /);
  const action = read('src/lib/learner/interest-actions.ts');
  assert.match(action, /requireLearner\(`\/courses\/\$\{slug\}`\)/);
  assert.ok(action.indexOf('requireLearner') < action.indexOf("rpc('course_interest_set'"));
  const results = read('src/components/catalog-results.tsx');
  assert.match(results, /id="soon-heading"/); assert.match(results, /lastPage && result\.soon\.length > 0/);
  const filters = read('src/components/catalog-filters.tsx');
  for (const id of ['course-delivery', 'course-month', 'course-price', 'course-sort']) assert.match(filters, new RegExp(`htmlFor="${id}"`));
});
