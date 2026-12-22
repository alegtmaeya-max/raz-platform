import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { withCatalogCache, type CacheWrap } from '../src/lib/catalog-cache';
import { loadCatalogPage, loadPublicCourse, readCatalogPageQuery, readCoursePageQuery, type RpcReader } from '../src/lib/catalog-pages';

// A stand-in for unstable_cache: stores what the function returns, stores nothing when it throws.
function fakeCache() {
  const store = new Map<string, unknown>();
  const wrap: CacheWrap = (fn, keyParts) => async () => {
    const key = keyParts.join('|');
    if (store.has(key)) return store.get(key) as never;
    const value = await fn();
    store.set(key, value);
    return value;
  };
  return { store, wrap };
}
const counted = (respond: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown }) => {
  const calls: string[] = [];
  const reader: RpcReader = async (name, args) => { calls.push(name); return respond(name, args); };
  return { calls, reader };
};
const catalogArgs = (over: Record<string, unknown> = {}) => ({ search_text: '', category_slug: '', after_created_at: null, after_id: null, category_after_slug: '', page_size: 12, ...over });
const courseArgs = (over: Record<string, unknown> = {}) => ({ course_slug: 'safety', offering_after_starts_at: null, offering_after_id: null, selected_offering_id: null,
  session_after_starts_at: null, session_after_id: null, trainer_after_id: null, ...over });
const page = { courses: [], categories: [], selected_category: null, has_more: false, next_cursor: null, categories_has_more: false, categories_next_cursor: null };

test('the first catalog page is read once and then served from the cache', async () => {
  const { wrap } = fakeCache(); const { calls, reader } = counted(() => ({ data: page, error: null }));
  const cached = withCatalogCache(reader, wrap);
  const first = await cached('training_catalog_page', catalogArgs()); const second = await cached('training_catalog_page', catalogArgs());
  assert.deepEqual(first, { data: page, error: null }); assert.deepEqual(second, first); assert.equal(calls.length, 1);
});
test('searches, categories and cursors are never cached, so visitors cannot fill the cache', async () => {
  const { store, wrap } = fakeCache(); const { calls, reader } = counted(() => ({ data: page, error: null }));
  const cached = withCatalogCache(reader, wrap);
  for (const over of [{ search_text: 'x' }, { category_slug: 'safety' }, { after_created_at: '2026-01-01T00:00:00Z', after_id: 'a' }, { category_after_slug: 'b' }]) {
    await cached('training_catalog_page', catalogArgs(over)); await cached('training_catalog_page', catalogArgs(over));
  }
  assert.equal(calls.length, 8); assert.equal(store.size, 0);
  for (const over of [{ selected_offering_id: 'o' }, { offering_after_id: 'o', offering_after_starts_at: 't' }, { session_after_id: 's', session_after_starts_at: 't' }, { trainer_after_id: 't' }]) {
    await cached('training_public_course', courseArgs(over));
  }
  assert.equal(store.size, 0);
});
test('a failed read is returned as it is and never stored', async () => {
  const { store, wrap } = fakeCache(); let failing = true;
  const { calls, reader } = counted(() => failing ? { data: null, error: { code: '57014' } } : { data: page, error: null });
  const cached = withCatalogCache(reader, wrap);
  assert.deepEqual(await cached('training_catalog_page', catalogArgs()), { data: null, error: { code: '57014' } });
  assert.equal(store.size, 0); assert.equal(calls.length, 1);
  failing = false;
  assert.deepEqual(await cached('training_catalog_page', catalogArgs()), { data: page, error: null });
  assert.equal(store.size, 1);
});
test('a course page is cached only when the course exists; an unknown slug costs one read and stores nothing', async () => {
  const { store, wrap } = fakeCache();
  const known = { course: { id: 'c' }, offerings: [] };
  const { calls, reader } = counted((_, args) => ({ data: args.course_slug === 'safety' ? known : { course: null, offerings: [] }, error: null }));
  const cached = withCatalogCache(reader, wrap);
  await cached('training_public_course', courseArgs()); await cached('training_public_course', courseArgs());
  assert.equal(calls.length, 1); assert.deepEqual([...store.keys()], ['course:safety']);
  const missing = await cached('training_public_course', courseArgs({ course_slug: 'nope' }));
  assert.deepEqual(missing, { data: { course: null, offerings: [] }, error: null });
  assert.equal(calls.length, 2); assert.equal(store.size, 1);
});
test('when the cache layer itself fails, the database answers', async () => {
  const broken: CacheWrap = () => async () => { throw new Error('cache down'); };
  const { calls, reader } = counted(() => ({ data: page, error: null }));
  assert.deepEqual(await withCatalogCache(reader, broken)('training_catalog_page', catalogArgs()), { data: page, error: null });
  assert.equal(calls.length, 1);
});
test('other functions pass straight through', async () => {
  const { store, wrap } = fakeCache(); const { calls, reader } = counted(() => ({ data: { ok: true }, error: null }));
  await withCatalogCache(reader, wrap)('organization_public', {});
  assert.equal(calls.length, 1); assert.equal(store.size, 0);
});
test('the real loaders give the same result from the cache as from the database', async () => {
  const { wrap } = fakeCache();
  const { calls, reader } = counted(() => ({ data: page, error: null }));
  const cached = withCatalogCache(reader, wrap);
  const direct = await loadCatalogPage(reader, readCatalogPageQuery({}));
  const first = await loadCatalogPage(cached, readCatalogPageQuery({})); const second = await loadCatalogPage(cached, readCatalogPageQuery({}));
  assert.equal(direct.state, 'ready'); assert.deepEqual(first, direct); assert.deepEqual(second, direct);
  assert.equal(calls.length, 2);
  assert.equal((await loadPublicCourse(cached, 'Not A Slug!', readCoursePageQuery({}))).state, 'not_found');
});
test('every action that changes what the public catalog shows expires the cache', () => {
  for (const file of ['../src/lib/training/actions.ts', '../src/app/admin/training/trainers/actions.ts', '../src/lib/removal/actions.ts']) {
    const source = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(source, /revalidateCatalog\(\)/, file);
  }
  const catalog = fs.readFileSync(new URL('../src/lib/catalog.ts', import.meta.url), 'utf8');
  assert.match(catalog, /withCatalogCache\(reader, wrap\)/);
});

const browseArgs = (over: Record<string, unknown> = {}) => ({ search_text: '', category_slug: '', delivery: '', month_filter: '', price_filter: '', sort_by: 'soonest', page_offset: 0, page_size: 12, category_after_slug: '', ...over });
test('the unfiltered browse view is cached once; any filter, sort, page or cursor bypasses the cache', async () => {
  const { store, wrap } = fakeCache(); const { calls, reader } = counted(() => ({ data: page, error: null }));
  const cached = withCatalogCache(reader, wrap);
  await cached('training_catalog_browse', browseArgs()); await cached('training_catalog_browse', browseArgs());
  assert.equal(calls.length, 1); assert.equal(store.size, 1);
  const before = calls.length;
  const variants = [{ search_text: 'x' }, { category_slug: 's' }, { delivery: 'online' }, { month_filter: '2027-01' }, { price_filter: 'free' }, { sort_by: 'newest' }, { page_offset: 12 }, { category_after_slug: 'b' }];
  for (const over of variants) { await cached('training_catalog_browse', browseArgs(over)); await cached('training_catalog_browse', browseArgs(over)); }
  assert.equal(calls.length - before, variants.length * 2); assert.equal(store.size, 1);
});
