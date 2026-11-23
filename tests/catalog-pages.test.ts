import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogPageHref, coursePageHref, loadCatalogPage, loadPublicCourse, readCatalogPageQuery, readCoursePageQuery } from '../src/lib/catalog-pages';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const course = { id: id(1), slug: 'project-management', title: 'إدارة المشاريع', summary: 'تعلم إدارة المشاريع بخطوات عملية',
  audience: 'المهتمون بإدارة المشاريع', prerequisites: '', outcomes: ['تحديد النطاق'], category: null };
const offering = { id: id(2), starts_at: '2027-01-01T09:00:00+00:00', ends_at: '2027-01-01T10:00:00+00:00',
  price_halalas: 10000, capacity: 10, delivery_mode: 'online', registration_opens_at: '2026-12-01T09:00:00+00:00',
  registration_closes_at: '2027-01-01T09:00:00+00:00', attendance_threshold_bps: 8000, completion_requirements: 'إتمام الحضور', location: '' };
const catalog = () => ({ courses: [course], categories: [], selected_category: null, has_more: false, next_cursor: null,
  categories_has_more: false, categories_next_cursor: null });
const detail = () => ({ course, offerings: [offering], selected_offering: offering, selection_unavailable: false,
  offerings_has_more: false, offerings_next_cursor: null, sessions: [], sessions_has_more: false, sessions_next_cursor: null,
  trainers: [], trainers_has_more: false, trainers_next_cursor: null });

test('course detail links include the course title in their accessible name', () => {
  const source = readFileSync(new URL('../src/components/course-list.tsx', import.meta.url), 'utf8');
  assert.match(source, /aria-label=\{`التفاصيل والتسجيل: \$\{course\.title\}`\}/);
  assert.match(source, />التفاصيل والتسجيل<\/Link>/);
});

test('catalog sends filters and exact cursor to a bounded RPC, with no full-catalog fallback', async () => {
  const at = '2026-09-01T10:00:00.123456+00:00';
  const query = readCatalogPageQuery({ q: 'إدارة المشاريع', category: 'management', after: `${at}|${id(9)}` });
  const result = await loadCatalogPage(async (name, args) => {
    assert.equal(name, 'training_catalog_page');
    assert.deepEqual(args, { search_text: 'إدارة المشاريع', category_slug: 'management', after_created_at: at,
      after_id: id(9), category_after_slug: '', page_size: 12 });
    return { data: catalog(), error: null };
  }, query);
  assert.equal(result.state, 'ready');
  let calls = 0;
  const missingRpc = await loadCatalogPage(async () => { calls++; return { data: null, error: { code: 'PGRST202' } }; });
  assert.equal(missingRpc.state, 'error');
  assert.equal(calls, 1);
});

test('public projection drops unexpected account, role and audit fields', async () => {
  const result = await loadPublicCourse(async () => ({ data: { ...detail(),
    course: { ...course, user_id: 'private-account' },
    selected_offering: { ...offering, accepted_terms_version_id: 'private-terms' },
    trainers: [{ id: id(3), display_name: 'مدرب', bio: '', specialty: '', user_id: 'private-account', email: 'private@example.test' }],
  }, error: null }), course.slug);
  assert.equal(result.state, 'ready');
  assert.equal(result.trainers.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /private-account|private-terms|private@example|user_id|email/);
});

test('public readers count PostgreSQL Unicode characters without rejecting a valid page', async () => {
  const title = '🎓'.repeat(180);
  assert.equal(title.length, 360, 'the fixture distinguishes UTF-16 units from PostgreSQL characters');
  const catalogResult = await loadCatalogPage(async () => ({
    data: { ...catalog(), courses: [{ ...course, title }] }, error: null,
  }));
  assert.equal(catalogResult.state, 'ready');
  assert.equal(catalogResult.courses[0]?.title, title);
  const detailResult = await loadPublicCourse(async () => ({ data: { ...detail(), course: { ...course, title },
    trainers: [{ id: id(3), display_name: 'مدرب', bio: '', specialty: '🎓'.repeat(300) }],
  }, error: null }), course.slug);
  assert.equal(detailResult.state, 'ready');
  assert.equal(detailResult.trainers[0]?.specialty, '🎓'.repeat(300));
  assert.equal((await loadCatalogPage(async () => ({
    data: { ...catalog(), courses: [{ ...course, title: `${title}🎓` }] }, error: null,
  }))).state, 'error', 'the database character limit remains enforced');
});

test('oversized collections and inconsistent continuations fail closed', async () => {
  const oversized = await loadCatalogPage(async () => ({ data: { ...catalog(), courses: Array.from({ length: 25 }, (_, i) => ({ ...course, id: id(i + 1) })) }, error: null }));
  assert.equal(oversized.state, 'error');
  const cursor = await loadCatalogPage(async () => ({ data: { ...catalog(), has_more: true, next_cursor: { at: offering.starts_at, id: id(99) } }, error: null }));
  assert.equal(cursor.state, 'error');
  const sessions = await loadPublicCourse(async () => ({ data: { ...detail(), sessions: Array.from({ length: 51 }, (_, i) => ({ id: id(i + 1), title: 'جلسة', starts_at: offering.starts_at, ends_at: offering.ends_at })) }, error: null }), course.slug);
  assert.equal(sessions.state, 'error');
});

test('single-course reader uses only the selected slug and program cursor', async () => {
  const query = readCoursePageQuery({ offering: offering.id, trainers_after: id(3) });
  const result = await loadPublicCourse(async (name, args) => {
    assert.equal(name, 'training_public_course');
    assert.equal(args.course_slug, course.slug);
    assert.equal(args.selected_offering_id, offering.id);
    assert.equal(args.trainer_after_id, id(3));
    return { data: detail(), error: null };
  }, course.slug, query);
  assert.equal(result.state, 'ready');
  const wrongCourse = await loadPublicCourse(async () => ({ data: detail(), error: null }), 'other-course');
  assert.equal(wrongCourse.state, 'error');
});

test('missing source, request failures and absent published course stay distinct', async () => {
  assert.equal((await loadCatalogPage(null)).state, 'unconfigured');
  assert.equal((await loadPublicCourse(null, course.slug)).state, 'unconfigured');
  assert.equal((await loadPublicCourse(async () => { throw new Error('unreachable'); }, course.slug)).state, 'error');
  const absent = { ...detail(), course: null, offerings: [], selected_offering: null };
  assert.equal((await loadPublicCourse(async () => ({ data: absent, error: null }), course.slug)).state, 'not_found');
  let called = false;
  assert.equal((await loadPublicCourse(async () => { called = true; return { data: null, error: null }; }, '../private')).state, 'not_found');
  assert.equal(called, false);
});

test('query links preserve filters and datetime precision, while malformed cursors reset safely', () => {
  const at = '2026-09-01T10:00:00.123456+00:00';
  const query = readCatalogPageQuery({ q: 'تَعَلّم & إدارة', category: 'management', after: `${at}|${id(1)}` });
  const href = catalogPageHref(query);
  assert.equal(new URL(href, 'https://example.test').searchParams.get('after'), `${at}|${id(1)}`);
  assert.equal(new URL(href, 'https://example.test').searchParams.get('q'), query.q);
  assert.equal(new URL(catalogPageHref(query, { cursor: null }), 'https://example.test').searchParams.has('after'), false);
  assert.equal(readCatalogPageQuery({ after: `not-a-date|${id(1)}` }).cursor, null);
  assert.equal(readCatalogPageQuery({ q: 'x'.repeat(1000) }).q.length, 160);
  const details = readCoursePageQuery({ offering: id(2), sessions_after: `${at}|${id(3)}`, trainers_after: id(4) });
  const selected = new URL(coursePageHref(course.slug, details, { offeringId: id(5), sessionCursor: null, trainerCursor: null }), 'https://example.test');
  assert.equal(selected.searchParams.get('offering'), id(5));
  assert.equal(selected.searchParams.has('sessions_after'), false);
  assert.equal(selected.searchParams.has('trainers_after'), false);
});

test('public course route exposes a unique dynamic title without duplicating its catalog read', () => {
  const source = readFileSync(new URL('../src/app/courses/[slug]/page.tsx', import.meta.url), 'utf8');
  assert.match(source, /export async function generateMetadata/);
  assert.match(source, /title: result\.course\?\.title \?\? 'تفاصيل الدورة'/);
  assert.match(source, /const readCourseRoute = cache/);
  assert.equal(source.match(/await readCourseRoute\(/g)?.length, 2);
});
