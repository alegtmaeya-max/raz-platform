import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';

type Row = { id: string; version: number; [key: string]: unknown };
type Overview = {
  course_count: number; draft_count: number; offering_count: number; published_offering_count: number;
  recent_courses: Array<Row & { offering_count: number; status: string }>;
  next_offerings: Array<Row & { course_title: string; starts_at: string; status: string }>;
};
const reason = 'Approved isolated bounded overview fixture';

async function rpc<T = Row>(db: PGlite, sql: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${sql} as value`, args)).rows[0].value;
}
const save = (db: PGlite, entity: string, payload: object) =>
  rpc<Row>(db, 'training_save($1,$2,$3,$4)', [entity, JSON.stringify(payload), 0, reason]);

test('training overview returns only bounded dashboard data with accurate totals', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', reason]);
    await asUser(db, 2, { aal: 'aal2' });

    const category = await save(db, 'category', { name: 'Overview category', slug: 'overview-category', description: '', active: true });
    const courses: Row[] = [];
    const offerings: Row[] = [];
    for (let index = 0; index < 6; index += 1) {
      const course = await save(db, 'course', {
        slug: `overview-course-${index}`, title: `Overview course ${index}`, summary: 'Bounded dashboard fixture.',
        outcomes: ['Verify overview'], audience: 'Acceptance testers', prerequisites: '', category_id: category.id,
      });
      courses.push(course);
      offerings.push(await save(db, 'offering', {
        course_id: course.id,
        starts_at: `2099-01-${String(index + 10).padStart(2, '0')}T09:00:00Z`,
        ends_at: `2099-01-${String(index + 10).padStart(2, '0')}T13:00:00Z`,
        registration_opens_at: '2099-01-01T00:00:00Z', registration_closes_at: '2099-01-09T23:00:00Z',
        delivery_mode: 'online', location: '', price_halalas: 10000, capacity: 20,
        attendance_threshold_bps: 8000, completion_requirements: 'Attend the course.',
      }));
    }
    await db.exec('reset role;');
    await db.query("update public.courses set status='published' where id=$1", [courses[0].id]);
    await db.query("update public.courses set status='archived' where id=$1", [courses[1].id]);
    await db.query("update public.offerings set status='published' where id=$1", [offerings[0].id]);
    await db.query("update public.offerings set status='archived' where id=$1", [offerings[5].id]);
    await asUser(db, 2, { aal: 'aal2' });

    const overview = await rpc<Overview>(db, 'training_overview()');
    assert.equal(overview.course_count, 6);
    assert.equal(overview.draft_count, 4);
    assert.equal(overview.offering_count, 6);
    assert.equal(overview.published_offering_count, 1);
    assert.equal(overview.recent_courses.length, 4);
    assert.ok(overview.recent_courses.every(course => course.status === 'draft' && course.offering_count === 1));
    assert.equal(overview.next_offerings.length, 5);
    assert.deepEqual(overview.next_offerings.map(offering => offering.course_title), [
      'Overview course 0', 'Overview course 1', 'Overview course 2', 'Overview course 3', 'Overview course 4',
    ]);
    assert.ok(overview.next_offerings.every(offering => offering.status !== 'archived'));
    assert.equal('categories' in overview, false);
    assert.equal('trainers' in overview, false);
    assert.equal('sessions' in overview, false);
    assert.equal('assignments' in overview, false);

    await asUser(db, 1, { aal: 'aal2' });
    assert.ok(await rpc(db, 'training_overview()')); // 2026-11-29: a system administrator now passes every role check.
    await asAnon(db);
    await assert.rejects(rpc(db, 'training_overview()'), /permission denied/);
  } finally {
    await db.close();
  }
});
