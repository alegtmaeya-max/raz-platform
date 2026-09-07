import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCourse, loadCourses, type CatalogSource, type Course, type Offering } from '../src/lib/catalog-data';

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
