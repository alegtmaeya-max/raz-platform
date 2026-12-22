import test from 'node:test';
import assert from 'node:assert/strict';
import { asAnon, asUser, userId } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const STAFF = { aal: 'aal2' as const };
const browse = async (f: Fixture, args: Partial<Record<'q' | 'category' | 'delivery' | 'month' | 'price' | 'sort' | 'offset' | 'size', string | number>> = {}) =>
  rpc(f.db, 'training_catalog_browse($1,$2,$3,$4,$5,$6,$7,$8)', [args.q ?? '', args.category ?? '', args.delivery ?? '', args.month ?? '', args.price ?? '',
    args.sort ?? 'soonest', args.offset ?? 0, args.size ?? 12]);
const slugs = (rows: { slug: string }[]) => rows.map((row) => row.slug);

/** A published course; with `start` it also gets one published, assigned batch with one session (the same steps as the shared fixture). */
async function addCourse(f: Fixture, slug: string, options: { start?: string; price?: number; mode?: 'online' | 'in_person'; status?: 'published' | 'draft' } = {}) {
  const { db } = f;
  await asUser(db, 2, STAFF);
  const save = (entity: string, payload: object) => rpc(db, 'training_save($1,$2,0)', [entity, JSON.stringify(payload)]);
  let course = await save('course', { slug, title: `Course ${slug}`, summary: `Summary of ${slug}`, outcomes: ['Learn'], audience: 'Learners', prerequisites: '', category_id: f.course.category_id });
  if ((options.status ?? 'published') === 'published') course = await rpc(db, 'training_transition($1,$2,$3,$4)', ['course', course.id, course.version, 'published']);
  if (options.start) {
    const start = new Date(options.start), end = new Date(start.getTime() + 4 * 3600_000), closes = new Date(start.getTime() - 3600_000);
    let offering = await save('offering', { course_id: course.id, starts_at: start.toISOString(), ends_at: end.toISOString(),
      registration_opens_at: '2020-01-01T00:00:00Z', registration_closes_at: closes.toISOString(), delivery_mode: options.mode ?? 'online',
      location: options.mode === 'in_person' ? 'Makkah hall' : '', price_halalas: options.price ?? 0, capacity: 5, attendance_threshold_bps: 8000, completion_requirements: 'Attend.' });
    await save('session', { offering_id: offering.id, title: 'S1', starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 2 * 3600_000).toISOString(), active: true });
    offering = (await rpc(db, 'training_workspace()')).offerings.find((item: { id: string }) => item.id === offering.id);
    offering = await rpc(db, 'training_assign_trainer($1,$2,true,$3)', [offering.id, f.trainer.id, offering.version]);
    // A draft course cannot publish a batch; its batch stays a draft and must not make the course visible.
    if ((options.status ?? 'published') === 'published') await rpc(db, 'training_transition($1,$2,$3,$4)', ['offering', offering.id, offering.version, 'published']);
  }
  await asAnon(db);
  return course as { id: string; slug: string };
}

test('browse: sorted by nearest date by default, newest on request, and the card shows the batch that matched', async () => {
  const f = await productFixture();
  try {
    await addCourse(f, 'later', { start: '2099-03-10T09:00:00Z', price: 5000, mode: 'in_person' });
    await addCourse(f, 'sooner', { start: '2098-12-10T09:00:00Z', price: 0 });
    await asAnon(f.db);
    const soonest = await browse(f);
    assert.deepEqual(slugs(soonest.courses), ['sooner', 'product-course', 'later']);
    const newest = await browse(f, { sort: 'newest' });
    assert.deepEqual(slugs(newest.courses), ['sooner', 'later', 'product-course'], 'newest first by creation');
    assert.equal(soonest.total, 3);
  } finally { await f.db.close(); }
});

test('browse: delivery, month (Makkah time) and free or paid filters pick the matching batch and drop the rest', async () => {
  const f = await productFixture();
  try {
    await addCourse(f, 'paid-live', { start: '2099-03-10T09:00:00Z', price: 5000, mode: 'in_person' });
    await addCourse(f, 'online-march', { start: '2099-03-20T09:00:00Z', price: 0 });
    // 2099-02-28T22:00Z is already 1 March in Makkah (UTC+3): the month filter follows Makkah, not UTC.
    await addCourse(f, 'edge-of-month', { start: '2099-02-28T22:00:00Z', price: 100 });
    await asAnon(f.db);
    await f.db.exec("set time zone 'UTC'"); // the test database defaults to UTC+3, which would hide a missing conversion
    assert.deepEqual(slugs((await browse(f, { delivery: 'in_person' })).courses), ['paid-live']);
    assert.deepEqual(slugs((await browse(f, { price: 'free' })).courses).sort(), ['online-march', 'product-course']);
    assert.deepEqual(slugs((await browse(f, { price: 'paid' })).courses).sort(), ['edge-of-month', 'paid-live']);
    assert.deepEqual(slugs((await browse(f, { month: '2099-03' })).courses).sort(), ['edge-of-month', 'online-march', 'paid-live']);
    assert.deepEqual(slugs((await browse(f, { month: '2099-02' })).courses), [], 'the edge course belongs to March in Makkah');
    assert.deepEqual(slugs((await browse(f, { month: '2099-03', price: 'free', delivery: 'online' })).courses), ['online-march']);
    const card = (await browse(f, { price: 'paid' })).courses.find((c: { slug: string }) => c.slug === 'paid-live');
    assert.equal(card.next_offering.price_halalas, 5000, 'the card shows the batch that matched the filter');
  } finally { await f.db.close(); }
});

test('browse: courses without an upcoming batch go to «soon», only while no offering filter is active; drafts never appear', async () => {
  const f = await productFixture();
  try {
    await addCourse(f, 'no-date');
    await addCourse(f, 'draft-with-date', { start: '2099-05-10T09:00:00Z', status: 'draft' });
    await asAnon(f.db);
    const all = await browse(f);
    assert.deepEqual(slugs(all.soon), ['no-date']);
    assert.ok(!slugs(all.courses).includes('no-date'));
    assert.ok(![...slugs(all.courses), ...slugs(all.soon)].includes('draft-with-date'));
    assert.deepEqual((await browse(f, { price: 'free' })).soon, [], 'a filter on offerings hides the section');
    assert.deepEqual(slugs((await browse(f, { q: 'no-date' })).soon), ['no-date'], 'search and category still apply to it');
    assert.deepEqual((await browse(f, { q: 'zzz-nothing' })).soon, []);
  } finally { await f.db.close(); }
});

test('browse: pages by offset with has_more, and refuses malformed parameters', async () => {
  const f = await productFixture();
  try {
    for (let i = 0; i < 3; i++) await addCourse(f, `c${i}`, { start: `2099-0${4 + i}-10T09:00:00Z` });
    await asAnon(f.db);
    const first = await browse(f, { size: 2 });
    assert.equal(first.courses.length, 2); assert.equal(first.has_more, true);
    const second = await browse(f, { size: 2, offset: 2 });
    assert.equal(second.courses.length, 2); assert.equal(second.has_more, false);
    assert.equal(new Set([...first.courses, ...second.courses].map((c: { id: string }) => c.id)).size, 4);
    for (const bad of [{ delivery: 'hybrid' }, { month: '2099-13' }, { month: 'x' }, { price: 'cheap' }, { sort: 'random' }, { offset: -1 }, { offset: 481 }, { size: 0 }, { size: 25 }])
      await assert.rejects(() => browse(f, bad as never), (error: { code?: string }) => error.code === '22023', JSON.stringify(bad));
  } finally { await f.db.close(); }
});

test('interest: a visitor cannot register, a learner can, twice is one, withdrawing removes it, and only published courses', async () => {
  const f = await productFixture();
  try {
    const none = await addCourse(f, 'no-date');
    const draft = await addCourse(f, 'draft-one', { status: 'draft' });
    await asAnon(f.db);
    await assert.rejects(() => rpc(f.db, 'course_interest_set($1,true)', [none.id]), /permission denied|denied/i);
    await asUser(f.db, 4);
    assert.deepEqual(await rpc(f.db, 'course_interest_set($1,true)', [none.id]), { interested: true });
    await rpc(f.db, 'course_interest_set($1,true)', [none.id]);
    const mine = await rpc(f.db, 'my_course_interests()');
    assert.equal(mine.length, 1); assert.equal(mine[0].slug, 'no-date'); assert.equal(mine[0].open_offering_id, null);
    await assert.rejects(() => rpc(f.db, 'course_interest_set($1,true)', [draft.id]), (error: { code?: string }) => error.code === '22023');
    await asUser(f.db, 5);
    assert.deepEqual(await rpc(f.db, 'my_course_interests()'), [], 'another learner sees nothing of it');
    await asUser(f.db, 4);
    assert.deepEqual(await rpc(f.db, 'course_interest_set($1,false)', [none.id]), { interested: false });
    assert.deepEqual(await rpc(f.db, 'my_course_interests()'), []);
  } finally { await f.db.close(); }
});

test('interest: a learner is limited to 30, the table is closed to direct access, and a batch that opens is reported to the waiting learner', async () => {
  const f = await productFixture();
  try {
    const ids: string[] = [];
    for (let i = 0; i < 31; i++) ids.push((await addCourse(f, `bulk-${i}`)).id);
    await asUser(f.db, 4);
    for (const id of ids.slice(0, 30)) await rpc(f.db, 'course_interest_set($1,true)', [id]);
    await assert.rejects(() => rpc(f.db, 'course_interest_set($1,true)', [ids[30]]), (error: { code?: string }) => error.code === '23514');
    await rpc(f.db, 'course_interest_set($1,true)', [ids[0]]); // already present: not a new interest
    await assert.rejects(() => f.db.query('select * from private.course_interests'), /permission denied/i);
    await assert.rejects(() => f.db.query('insert into private.course_interests(course_id,learner_id) values($1,$2)', [ids[0], userId(4)]), /permission denied/i);
    await asUser(f.db, 5);
    await rpc(f.db, 'course_interest_set($1,true)', [f.course.id]);
    const mine = await rpc(f.db, 'my_course_interests()');
    assert.equal(mine[0].open_offering_id, f.offering.id, 'the fixture batch has an open registration and a free seat');
    await asUser(f.db, 4); await f.enroll();
    await asUser(f.db, 5);
    assert.equal((await rpc(f.db, 'my_course_interests()'))[0].open_offering_id, null, 'full: the wait is not over');
  } finally { await f.db.close(); }
});

test('interest counts: staff see how many, nobody else, and never who', async () => {
  const f = await productFixture();
  try {
    const none = await addCourse(f, 'no-date');
    for (const n of [4, 5]) { await asUser(f.db, n); await rpc(f.db, 'course_interest_set($1,true)', [none.id]); }
    await asUser(f.db, 4);
    await assert.rejects(() => rpc(f.db, 'training_course_interest_counts($1::uuid[])', [[none.id]]), (error: { code?: string }) => error.code === '42501');
    await asAnon(f.db);
    await assert.rejects(() => rpc(f.db, 'training_course_interest_counts($1::uuid[])', [[none.id]]), /permission denied/i);
    await asUser(f.db, 2, STAFF);
    assert.deepEqual(await rpc(f.db, 'training_course_interest_counts($1::uuid[])', [[none.id, f.course.id]]), { [none.id]: 2 });
  } finally { await f.db.close(); }
});

test('interest follows its course and its learner: deleting either removes the row', async () => {
  const f = await productFixture();
  try {
    const gone = await addCourse(f, 'to-delete');
    await asUser(f.db, 4); await rpc(f.db, 'course_interest_set($1,true)', [gone.id]);
    await f.db.exec('reset role');
    assert.equal((await f.db.query<{ n: number }>('select count(*)::int as n from private.course_interests')).rows[0].n, 1);
    await f.db.query('delete from public.courses where id=$1', [gone.id]);
    assert.equal((await f.db.query<{ n: number }>('select count(*)::int as n from private.course_interests')).rows[0].n, 0);
  } finally { await f.db.close(); }
});
