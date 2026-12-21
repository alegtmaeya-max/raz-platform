import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogCategories, filterCourses, formatHalalas, formatMakkahDate, loadCourse, loadCourses,
  publicCatalogSource, readCatalogFilters, registrationWindow, type CatalogSource, type Course, type Offering } from '../src/lib/catalog-data';

const course: Course = {
  id: 'test-course', slug: 'isolated-course', title: 'دورة اختبار معزولة',
  summary: 'بيانات محلية لا تُنشر في الموقع', outcomes: ['مخرج اختباري'],
};
const offering: Offering = {
  id: 'test-offering', starts_at: '2027-01-01T09:00:00Z', ends_at: '2027-01-02T09:00:00Z',
  price_halalas: 15000, delivery_mode: 'online',
};
function source(overrides: Partial<CatalogSource> = {}): CatalogSource {
  return {
    courses: async () => ({ data: [course], error: null }),
    course: async () => ({ data: course, error: null }),
    offerings: async () => ({ data: [offering], error: null }),
    ...overrides,
  };
}
const failure = { message: 'internal provider details must not reach the page' };

test('catalog distinguishes an unconfigured source, an empty successful query and available courses', async () => {
  assert.deepEqual(await loadCourses(() => null), { courses: [], state: 'unconfigured' });
  assert.deepEqual(await loadCourses(() => source({ courses: async () => ({ data: [], error: null }) })), { courses: [], state: 'ready' });
  assert.deepEqual(await loadCourses(() => source()), { courses: [course], state: 'ready' });
});

test('catalog query errors, network rejection and client initialization failure never look empty or leak details', async () => {
  const factories = [
    () => source({ courses: async () => ({ data: [course], error: failure }) }),
    () => source({ courses: async () => { throw failure; } }),
    () => source({ courses: async () => ({ data: null, error: null }) }),
    () => { throw failure; },
  ];
  for (const factory of factories) assert.deepEqual(await loadCourses(factory), { courses: [], state: 'error' });
});

test('only a successful missing course returns not_found; configuration and transport failures stay distinct', async () => {
  let offeringQueries = 0;
  const offerings = async () => { offeringQueries++; return { data: [], error: null }; };
  assert.deepEqual(await loadCourse(() => null, course.slug), { course: null, offerings: [], state: 'unconfigured' });
  assert.deepEqual(await loadCourse(() => source({ course: async () => ({ data: null, error: null }), offerings }), course.slug), { course: null, offerings: [], state: 'not_found' });
  for (const factory of [
    () => source({ course: async () => ({ data: course, error: failure }), offerings }),
    () => source({ course: async () => { throw failure; }, offerings }),
    () => { throw failure; },
  ]) assert.deepEqual(await loadCourse(factory, course.slug), { course: null, offerings: [], state: 'error' });
  assert.equal(offeringQueries, 0, 'unavailable courses must not trigger a second query');
});

test('offering failures keep the loaded course visible without presenting the schedule as empty', async () => {
  for (const offerings of [
    async () => ({ data: [offering], error: failure }),
    async () => { throw failure; },
    async () => ({ data: null, error: null }),
  ]) {
    assert.deepEqual(await loadCourse(() => source({ offerings }), course.slug), { course, offerings: [], state: 'offerings_error' });
  }
});

test('course details query the requested slug and its schedule using an explicit UTC cutoff', async () => {
  const calls: string[][] = [];
  const now = new Date('2026-09-07T12:00:00Z');
  const result = await loadCourse(() => source({
    course: async (slug) => { calls.push(['course', slug]); return { data: course, error: null }; },
    offerings: async (id, from) => { calls.push(['offerings', id, from]); return { data: [offering], error: null }; },
  }), course.slug, now);
  assert.deepEqual(result, { course, offerings: [offering], state: 'ready' });
  assert.deepEqual(calls, [['course', course.slug], ['offerings', course.id, now.toISOString()]]);
});

test('an empty successful schedule remains ready and a later retry can recover from source failure', async () => {
  assert.deepEqual(await loadCourse(() => source({ offerings: async () => ({ data: [], error: null }) }), course.slug), { course, offerings: [], state: 'ready' });
  let attempts = 0;
  const retryingSource = source({
    courses: async () => ++attempts === 1 ? { data: null, error: failure } : { data: [course], error: null },
  });
  assert.equal((await loadCourses(() => retryingSource)).state, 'error');
  assert.deepEqual(await loadCourses(() => retryingSource), { courses: [course], state: 'ready' });
  assert.equal(attempts, 2);
});

test('Arabic catalog search combines literal words with category and handles diacritics without broadening category', () => {
  const management = { id: 'category-management', slug: 'management', name: 'الإدارة' };
  const technical = { id: 'category-technical', slug: 'technical', name: 'التقنية' };
  const items: Course[] = [
    { ...course, id: 'project-management', title: 'إِدَارَةُ المشاريع', summary: 'تخطيط العمل وتنفيذ المبادرات', category: management },
    { ...course, id: 'technical-management', title: 'ادارة الفرق التقنية', category: technical },
    { ...course, id: 'other-management', title: 'مهارات القيادة', category: management },
  ];
  assert.deepEqual(filterCourses(items, { q: '  ادارة   مشاريع  ', category: 'management' }).map((item) => item.id), ['project-management']);
  assert.equal(filterCourses(items, { q: 'ادارة', category: 'missing' }).length, 0);
  assert.equal(filterCourses(items, { q: "'); DROP TABLE courses; --", category: '' }).length, 0, 'search terms are literal text');
  assert.equal(filterCourses(items, { q: '', category: 'management' }).length, 2);
  assert.equal(filterCourses(items, { q: '', category: '' }).length, 3);
  assert.deepEqual(catalogCategories(items).map((item) => item.slug).sort(), ['management', 'technical']);
  assert.deepEqual(readCatalogFilters({ q: [' إدارة ', 'ignored'], category: ' management ' }), { q: 'إدارة', category: 'management' });
  assert.equal(readCatalogFilters({ q: 'ا'.repeat(300) }).q.length, 160);
});

test('registration windows use exact instants including the Makkah date boundary; prices reject fractional halalas', () => {
  const dated = { ...offering, registration_opens_at: '2026-12-31T21:00:00Z', registration_closes_at: '2027-01-01T08:00:00Z' };
  assert.equal(registrationWindow(dated, new Date('2026-12-31T20:59:59Z')), 'upcoming');
  assert.equal(registrationWindow(dated, new Date('2026-12-31T21:00:00Z')), 'open');
  assert.equal(registrationWindow(dated, new Date('2027-01-01T07:59:59Z')), 'open');
  assert.equal(registrationWindow(dated, new Date('2027-01-01T08:00:00Z')), 'closed');
  assert.equal(registrationWindow({ ...dated, registration_closes_at: '2027-01-03T08:00:00Z' }, new Date(offering.starts_at)), 'closed', 'registration never extends past the start');
  assert.equal(registrationWindow(dated, new Date('invalid')), 'closed');
  assert.equal(formatMakkahDate('2026-12-31T21:00:00Z'), formatMakkahDate('2027-01-01T12:00:00Z'), 'UTC evening belongs to the next Makkah date');
  assert.notEqual(formatMakkahDate('2026-12-31T20:59:59Z'), formatMakkahDate('2026-12-31T21:00:00Z'));
  assert.equal(formatHalalas(15001), new Intl.NumberFormat('ar-SA-u-nu-latn', { style: 'currency', currency: 'SAR' }).format(150.01));
  assert.equal(formatHalalas(0), new Intl.NumberFormat('ar-SA-u-nu-latn', { style: 'currency', currency: 'SAR' }).format(0));
  for (const invalid of [-1, 1.5, NaN, Infinity]) assert.equal(formatHalalas(invalid), 'السعر غير متاح');
});

test('public RPC adapter shares one request, joins safe profiles and sessions, and excludes unrelated or draft rows', async () => {
  let calls = 0;
  const catalog = publicCatalogSource(async () => {
    calls++;
    return { error: null, data: {
      courses: [{ ...course, status: 'published', category_id: 'category-a', private_note: 'secret' }, { ...course, id: 'draft-course', slug: 'draft', status: 'draft', category_id: null }],
      offerings: [
        { ...offering, course_id: course.id, status: 'published', capacity: 20, occupied_seats: 11 },
        { ...offering, id: 'draft-offering', course_id: course.id, status: 'draft' },
        { ...offering, id: 'other-offering', course_id: 'other-course', status: 'published' },
        { ...offering, id: 'past-offering', course_id: course.id, status: 'published', starts_at: '2020-01-01T09:00:00Z', ends_at: '2020-01-01T12:00:00Z' },
      ],
      categories: [{ id: 'category-a', slug: 'management', name: 'الإدارة' }],
      trainers: [{ id: 'trainer-a', display_name: 'مدرب اختباري', bio: 'نبذة عامة', specialty: 'إدارة', user_id: 'secret-account-id', email: 'private@example.test' }],
      sessions: [{ id: 'session-a', offering_id: offering.id, title: 'جلسة أولى', starts_at: offering.starts_at, ends_at: offering.ends_at, meeting_url: 'secret-link' }],
      assignments: [{ offering_id: offering.id, trainer_id: 'trainer-a' }],
    } };
  });
  const result = await loadCourse(() => catalog, course.slug, new Date('2026-09-07T12:00:00Z'));
  assert.equal(result.state, 'ready');
  assert.equal(calls, 1);
  assert.equal(result.course?.category?.name, 'الإدارة');
  assert.deepEqual(result.offerings.map((item) => item.id), [offering.id]);
  assert.equal(result.offerings[0].capacity, 20);
  assert.deepEqual(result.offerings[0].trainers, [{ id: 'trainer-a', display_name: 'مدرب اختباري', bio: 'نبذة عامة', specialty: 'إدارة' }]);
  assert.equal(result.offerings[0].sessions?.[0].title, 'جلسة أولى');
  assert.doesNotMatch(JSON.stringify(result), /secret|private@example|occupied_seats|meeting_url|user_id/);
  assert.equal((await catalog.courses()).data?.length, 1);
  assert.equal((await catalog.course('draft')).data, null);
});

test('malformed public RPC data remains an availability error instead of an empty catalog', async () => {
  for (const data of [null, {}, { courses: [], offerings: [] },
    { courses: [{ status: 'published' }], offerings: [], categories: [], trainers: [], sessions: [], assignments: [] }]) {
    const result = await loadCourses(() => publicCatalogSource(async () => ({ data, error: null })));
    assert.deepEqual(result, { courses: [], state: 'error' });
  }
});
