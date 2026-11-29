import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';

type Row = { id: string; version: number; [key: string]: unknown };
type CoursePage = { courses: Array<Row & { offering_count: number; published_offering_count: number }>; categories: Row[]; total: number; page: number; page_size: number };
const reason = 'Approved isolated paginated course fixture';

async function rpc<T = Row>(db: PGlite, sql: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${sql} as value`, args)).rows[0].value;
}
const save = (db: PGlite, entity: string, payload: object, expectedVersion = 0) =>
  rpc<Row>(db, 'training_save($1,$2,$3,$4)', [entity, JSON.stringify(payload), expectedVersion, reason]);
const page = (db: PGlite, search = '', status = '', category: string | null = null, number = 1, size = 25) =>
  rpc<CoursePage>(db, 'training_course_page($1,$2,$3,$4,$5)', [search, status, category, number, size]);

test('course list search and pagination stay bounded and preserve offering counts', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', reason]);
    await asUser(db, 2, { aal: 'aal2' });

    const firstCategory = await save(db, 'category', { name: 'First page category', slug: 'first-page-category', description: '', active: true });
    const secondCategory = await save(db, 'category', { name: 'Second page category', slug: 'second-page-category', description: '', active: true });
    const courses: Row[] = [];
    for (let index = 0; index < 31; index += 1) courses.push(await save(db, 'course', {
      slug: `bounded-course-${String(index).padStart(2, '0')}`,
      title: `Bounded course ${String(index).padStart(2, '0')}`,
      summary: index === 30 ? 'Unique server search phrase' : 'Ordinary course summary',
      outcomes: ['Complete the course'], audience: 'Learners', prerequisites: '',
      category_id: index % 2 ? secondCategory.id : firstCategory.id,
    }));
    await save(db, 'offering', {
      course_id: courses[0].id, starts_at: '2099-01-10T09:00:00Z', ends_at: '2099-01-10T13:00:00Z',
      registration_opens_at: '2099-01-01T00:00:00Z', registration_closes_at: '2099-01-09T23:00:00Z',
      delivery_mode: 'online', location: '', price_halalas: 10000, capacity: 20,
      attendance_threshold_bps: 8000, completion_requirements: 'Attend the course.',
    });
    await db.exec('reset role;');
    await db.query("update public.courses set status='archived' where id=$1", [courses[30].id]);
    await asUser(db, 2, { aal: 'aal2' });

    const first = await page(db);
    const second = await page(db, '', '', null, 2);
    assert.equal(first.courses.length, 25);
    assert.equal(second.courses.length, 6);
    assert.equal(first.total, 31);
    assert.equal(first.page_size, 25);
    assert.equal(new Set([...first.courses, ...second.courses].map(row => row.id)).size, 31);
    const offered = [...first.courses, ...second.courses].find(row => row.id === courses[0].id)!;
    assert.equal(offered.offering_count, 1);
    assert.equal(offered.published_offering_count, 0);
    assert.equal(first.categories.length, 2);

    const searched = await page(db, 'server search phrase');
    assert.deepEqual(searched.courses.map(row => row.id), [courses[30].id]);
    assert.equal((await page(db, '%_')).total, 0, 'wildcards are literal search text');
    assert.deepEqual((await page(db, '', 'archived')).courses.map(row => row.id), [courses[30].id]);
    assert.equal((await page(db, '', '', firstCategory.id)).total, 16);
    assert.equal((await page(db, '', '', null, 99999)).courses.length, 0);

    for (const params of [[null, '', null, 1, 25], ['', 'closed', null, 1, 25], ['', '', null, 0, 25], ['', '', null, 1, 101]]) {
      await assert.rejects(rpc(db, 'training_course_page($1,$2,$3,$4,$5)', params), { code: '22023' });
    }
    await asUser(db, 1, { aal: 'aal2' });
    assert.ok(await page(db)); // 2026-11-29: a system administrator now passes every role check.
    await asAnon(db);
    await assert.rejects(page(db), /permission denied/);
  } finally {
    await db.close();
  }
});
