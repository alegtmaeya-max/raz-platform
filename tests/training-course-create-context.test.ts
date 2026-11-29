import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, userId } from './helpers/database';

type Row = { id: string; version: number; [key: string]: unknown };
type CourseCreateContext = { categories: Row[] };
const reason = 'Approved isolated course create context fixture';

async function rpc<T = Row>(db: PGlite, sql: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${sql} as value`, args)).rows[0].value;
}

const save = (db: PGlite, entity: string, payload: object, expectedVersion = 0) =>
  rpc<Row>(db, 'training_save($1,$2,$3,$4)', [entity, JSON.stringify(payload), expectedVersion, reason]);

test('course create context returns only categories and enforces training administration access', async () => {
  const db = await createDatabase();
  try {
    await createUser(db, 1, { mfa: true });
    await createUser(db, 2, { mfa: true });
    await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), reason]);
    await asUser(db, 1, { aal: 'aal2' });
    await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', reason]);
    await asUser(db, 2, { aal: 'aal2' });

    const second = await save(db, 'category', { name: 'Second create category', slug: 'second-create-category', description: '', active: true });
    const first = await save(db, 'category', { name: 'First create category', slug: 'first-create-category', description: '', active: false });
    const hiddenCourse = await save(db, 'course', {
      slug: 'unrelated-create-course', title: 'Unrelated course title', summary: 'Unrelated course summary',
      outcomes: ['Unrelated outcome'], audience: 'Unrelated audience', prerequisites: '', category_id: second.id,
    });
    const context = await rpc<CourseCreateContext>(db, 'training_course_create_context()');

    assert.deepEqual(Object.keys(context), ['categories']);
    assert.deepEqual(context.categories.map(category => category.id), [first.id, second.id]);
    assert.equal(JSON.stringify(context).includes(hiddenCourse.id), false);
    assert.equal(JSON.stringify(context).includes('Unrelated course title'), false);

    await asUser(db, 1, { aal: 'aal2' });
    assert.ok(await rpc(db, 'training_course_create_context()')); // 2026-11-29: a system administrator now passes every role check.
    await asAnon(db);
    await assert.rejects(rpc(db, 'training_course_create_context()'), /permission denied/);
  } finally {
    await db.close();
  }
});
