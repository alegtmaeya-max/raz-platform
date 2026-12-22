import test from 'node:test';
import assert from 'node:assert/strict';
import { asAnon, asUser, userId } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const root = async (f: Fixture) => { await f.db.exec('reset role'); };
const sql = async <T = any>(f: Fixture, text: string, params: unknown[] = []) => { await root(f); return (await f.db.query<T>(text, params)).rows; };
const STAFF = { aal: 'aal2' as const };
const ID = '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const coverName = (course: string, ext = 'png') => `${course}/${crypto.randomUUID()}.${ext}`;
async function putObject(f: Fixture, name: string, size = 1000, mimetype = 'image/png') {
  await sql(f, `insert into storage.objects(bucket_id,name,metadata) values('course-covers',$1,$2)`, [name, JSON.stringify({ size, mimetype })]);
}
async function answers(f: Fixture, count: number, rating: (i: number) => number) {
  await root(f);
  const enrollment = (await f.db.query<{ id: string }>('select id from public.enrollments limit 1')).rows[0].id;
  for (let i = 0; i < count; i++) {
    const form = crypto.randomUUID();
    await f.db.query(`insert into private.learning_feedback_forms(id,offering_id,title,question,available_from,available_until,created_by)
      values($1,$2,'تقييم','ما رأيك في الدورة؟',now()-interval '2 days',now()-interval '1 day',$3)`, [form, f.offering.id, userId(2)]);
    await f.db.query('insert into private.learning_feedback_responses(form_id,enrollment_id,rating) values($1,$2,$3)', [form, enrollment, rating(i)]);
  }
}
const extras = async (f: Fixture, ids: string[]) => rpc(f.db, 'training_course_extras($1::uuid[])', [ids]);

test('extras: sessions, hours, no rating under five answers, a rating from five, and only published courses', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await sql(f, 'update public.offerings set capacity=10 where id=$1', [f.offering.id]);
    await asUser(db, 4); await f.enroll();
    await asAnon(db);
    const first = (await extras(f, [f.course.id]))[f.course.id];
    assert.deepEqual({ ...first, cover_path: null }, { cover_path: null, sessions: 1, hours: 2, seats_left: null, rating: null });
    await answers(f, 4, () => 5);
    await asAnon(db);
    assert.equal((await extras(f, [f.course.id]))[f.course.id].rating, null, 'four answers stay hidden');
    await answers(f, 1, () => 3);
    await asAnon(db);
    assert.deepEqual((await extras(f, [f.course.id]))[f.course.id].rating, { average: 4.6, count: 5 });
    await sql(f, "update public.courses set status='archived' where id=$1", [f.course.id]);
    await asAnon(db);
    assert.deepEqual(await extras(f, [f.course.id]), {}, 'an unpublished course is not described');
  } finally { await db.close(); }
});

test('extras: seats are shown only when fewer than a fifth remain; the list is bounded', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); await f.enroll();
    await sql(f, 'update public.offerings set capacity=5 where id=$1', [f.offering.id]);
    await asAnon(db);
    assert.equal((await extras(f, [f.course.id]))[f.course.id].seats_left, null, 'four of five seats left is not scarce');
    await sql(f, 'update public.offerings set capacity=1 where id=$1', [f.offering.id]);
    await asAnon(db);
    assert.equal((await extras(f, [f.course.id]))[f.course.id].seats_left, 0);
    await asAnon(db);
    await assert.rejects(db.query('select public.training_course_extras($1::uuid[])', [Array.from({ length: 51 }, () => crypto.randomUUID())]), { code: '22023' });
  } finally { await db.close(); }
});

test('cover: attach, replace and remove, only for course editors, only for a real allowed object under this course', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    const course = (await sql(f, 'select id,version from public.courses where id=$1', [f.course.id]))[0];
    const name = coverName(course.id);
    await asUser(db, 2, STAFF);
    await assert.rejects(db.query('select public.course_set_cover($1,$2,$3)', [course.id, name, course.version]), { code: '22023' }, 'no object uploaded yet');
    await putObject(f, name);
    await asUser(db, 2, STAFF);
    const saved = await rpc(db, 'course_set_cover($1,$2,$3)', [course.id, name, course.version]);
    assert.deepEqual(saved, { cover_path: name, old_path: null, version: course.version + 1 });
    // A second editor with a stale version is refused; the course keeps the cover.
    await asUser(db, 2, STAFF);
    await assert.rejects(db.query('select public.course_set_cover($1,$2,$3)', [course.id, name, course.version]), { code: '40001' });
    // Replace, then remove.
    const next = coverName(course.id, 'webp'); await putObject(f, next, 5000, 'image/webp');
    await asUser(db, 2, STAFF);
    assert.equal((await rpc(db, 'course_set_cover($1,$2,$3)', [course.id, next, course.version + 1])).old_path, name);
    await asUser(db, 2, STAFF);
    assert.equal((await rpc(db, 'course_set_cover($1,$2,$3)', [course.id, null, course.version + 2])).cover_path, null);
    assert.equal((await sql(f, 'select cover_path from public.courses where id=$1', [course.id]))[0].cover_path, null);
    const audit = await sql(f, "select details->>'removed' removed from private.audit_events where action='course.cover_changed' order by created_at");
    assert.deepEqual(audit.map(row => row.removed), ['false', 'false', 'true']);
  } finally { await db.close(); }
});

test('cover: a path of another course, a wrong type, an oversized object and a malformed name are all refused', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    const course = (await sql(f, 'select id,version from public.courses where id=$1', [f.course.id]))[0];
    const foreign = coverName(crypto.randomUUID()); await putObject(f, foreign);
    const gif = coverName(course.id); await putObject(f, gif, 1000, 'image/gif');
    const big = coverName(course.id); await putObject(f, big, 2097153);
    for (const path of [foreign, gif, big, `${course.id}/not-an-id.png`, `${course.id}/../x.png`, 'x']) {
      await asUser(db, 2, STAFF);
      await assert.rejects(db.query('select public.course_set_cover($1,$2,$3)', [course.id, path, course.version]), { code: '22023' }, path);
    }
    assert.equal((await sql(f, 'select cover_path from public.courses where id=$1', [course.id]))[0].cover_path, null);
  } finally { await db.close(); }
});

test('cover: learners, trainers and visitors cannot set it or upload to the bucket; editors can upload', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    const course = (await sql(f, 'select id,version from public.courses where id=$1', [f.course.id]))[0];
    const name = coverName(course.id); await putObject(f, name);
    for (const who of [4, 3]) {
      await asUser(db, who, who === 3 ? STAFF : undefined);
      await assert.rejects(db.query('select public.course_set_cover($1,$2,$3)', [course.id, name, course.version]), { code: '42501' });
      await assert.rejects(db.query(`insert into storage.objects(bucket_id,name,metadata) values('course-covers',$1,'{}')`, [coverName(course.id)]), { code: '42501' });
    }
    await asAnon(db);
    await assert.rejects(db.query('select public.course_set_cover($1,$2,$3)', [course.id, name, course.version]), { code: '42501' });
    await asUser(db, 2, STAFF);
    await db.query(`insert into storage.objects(bucket_id,name,metadata) values('course-covers',$1,'{}')`, [coverName(course.id)]);
  } finally { await db.close(); }
});

test('the bucket is public-read, limited to three image types and 2 MB, and the grants are closed', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    const bucket = (await sql(f, "select public,file_size_limit,allowed_mime_types from storage.buckets where id='course-covers'"))[0];
    assert.deepEqual(bucket, { public: true, file_size_limit: 2097152, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'] });
    const acl = await sql(f, `select p.proname, has_function_privilege('anon',p.oid,'execute') anon, has_function_privilege('authenticated',p.oid,'execute') authenticated
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.proname in ('course_set_cover','training_course_extras') order by 1`);
    assert.deepEqual(acl.map(r => [r.proname, r.anon, r.authenticated]),
      [['course_set_cover', false, true], ['course_set_cover', false, true], ['training_course_extras', true, true], ['training_course_extras', true, true]]);
    assert.match(coverName('x'), new RegExp(`^x/${ID}\\.png$`));
  } finally { await db.close(); }
});
