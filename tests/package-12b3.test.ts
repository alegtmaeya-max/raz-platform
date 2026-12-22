import test from 'node:test';
import assert from 'node:assert/strict';
import { asAnon, asUser } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const STAFF = { aal: 'aal2' as const };
const faq = (n: number) => Array.from({ length: n }, (_, i) => ({ q: `Question ${i + 1}?`, a: `Answer number ${i + 1}.` }));
const setFaq = (f: Fixture, items: unknown, version: number) => rpc(f.db, 'course_set_faq($1,$2,$3)', [f.course.id, JSON.stringify(items), version]);
const code = (expected: string) => (error: { code?: string }) => error.code === expected;
const courseVersion = async (f: Fixture) => { await f.db.exec('reset role'); return (await f.db.query<{ version: number }>('select version from public.courses where id=$1', [f.course.id])).rows[0].version; };

test('FAQ: staff with the training permission save up to 8 pairs, the course version moves, and the change is audited', async () => {
  const f = await productFixture();
  try {
    const version = await courseVersion(f);
    await asUser(f.db, 2, STAFF);
    assert.deepEqual(await setFaq(f, faq(3), version), { version: version + 1 });
    await asAnon(f.db);
    const page = await rpc(f.db, 'training_course_page_extras($1,null)', ['product-course']);
    assert.deepEqual(page.faq, faq(3));
    await f.db.exec('reset role');
    const audit = (await f.db.query<{ details: { items: number } }>("select details from private.audit_events where action='course.faq_changed'")).rows;
    assert.equal(audit.length, 1); assert.equal(audit[0].details.items, 3);
    await asUser(f.db, 2, STAFF);
    await setFaq(f, faq(8), version + 1);
    assert.deepEqual(await setFaq(f, [], version + 2), { version: version + 3 }, 'an empty list clears the FAQ');
  } finally { await f.db.close(); }
});

test('FAQ: refused when malformed, too long, too many, stale, or not by staff', async () => {
  const f = await productFixture();
  try {
    const version = await courseVersion(f);
    await asUser(f.db, 2, STAFF);
    const bad: unknown[] = [faq(9), [{ q: 'ab', a: 'Answer ok' }], [{ q: 'Question ok?', a: 'x'.repeat(1001) }], [{ q: 'q'.repeat(161), a: 'Answer ok' }],
      [{ q: 'Question ok?' }], [{ q: 'Question ok?', a: 'Answer ok', extra: 1 }], [{ q: 5, a: 'Answer ok' }], { q: 'x' }, 'text', [null]];
    for (const items of bad) await assert.rejects(() => setFaq(f, items, version), code('22023'), JSON.stringify(items).slice(0, 50));
    await assert.rejects(() => setFaq(f, faq(1), version + 5), code('40001'));
    await asUser(f.db, 4);
    await assert.rejects(() => setFaq(f, faq(1), version), code('42501'));
    await asAnon(f.db);
    await assert.rejects(() => setFaq(f, faq(1), version), /permission denied/i);
    await f.db.exec('reset role');
    await assert.rejects(() => f.db.query(`update public.courses set faq='[{"q":"no"}]' where id=$1`, [f.course.id]), /check|violates/i, 'the table itself rejects a malformed FAQ');
  } finally { await f.db.close(); }
});

test('session descriptions: saved by staff, shown publicly only for the selected published batch, blank removes, version untouched', async () => {
  const f = await productFixture();
  try {
    await f.db.exec('reset role');
    const before = (await f.db.query<{ version: number }>('select version from private.training_sessions where id=$1', [f.session.id])).rows[0].version;
    await asUser(f.db, 2, STAFF);
    assert.deepEqual(await rpc(f.db, 'session_set_description($1,$2)', [f.session.id, '  Introduction and goals  ']), { description: 'Introduction and goals' });
    await asAnon(f.db);
    const shown = await rpc(f.db, 'training_course_page_extras($1,$2)', ['product-course', f.offering.id]);
    assert.deepEqual(shown.descriptions, { [f.session.id]: 'Introduction and goals' });
    assert.deepEqual((await rpc(f.db, 'training_course_page_extras($1,null)', ['product-course'])).descriptions, {}, 'no batch selected: none');
    await asUser(f.db, 2, STAFF);
    assert.deepEqual(await rpc(f.db, 'training_session_descriptions($1)', [f.offering.id]), { [f.session.id]: 'Introduction and goals' });
    for (const text of ['ab', 'x'.repeat(301)]) await assert.rejects(() => rpc(f.db, 'session_set_description($1,$2)', [f.session.id, text]), code('22023'));
    await rpc(f.db, 'session_set_description($1,$2)', [f.session.id, '   ']);
    assert.deepEqual(await rpc(f.db, 'training_session_descriptions($1)', [f.offering.id]), {});
    await f.db.exec('reset role');
    assert.equal((await f.db.query<{ version: number }>('select version from private.training_sessions where id=$1', [f.session.id])).rows[0].version, before,
      'attendance is checked against the session version, so a description must not change it');
    await asUser(f.db, 4);
    await assert.rejects(() => rpc(f.db, 'session_set_description($1,$2)', [f.session.id, 'Learner text']), code('42501'));
    await assert.rejects(() => rpc(f.db, 'training_session_descriptions($1)', [f.offering.id]), code('42501'));
    await asAnon(f.db);
    await assert.rejects(() => f.db.query('select * from private.session_descriptions'), /permission denied/i);
  } finally { await f.db.close(); }
});

test('certificate block: the stricter of the batch threshold and the rule, with the rule\'s extra requirements', async () => {
  const f = await productFixture();
  try {
    await asAnon(f.db);
    const base = (await rpc(f.db, 'training_course_page_extras($1,$2)', ['product-course', f.offering.id])).certificate;
    assert.deepEqual(base, { attendance_bps: 8000, assessments: false, assignments: false }, 'the fixture batch asks for 80 percent and no rule is saved');
    await asUser(f.db, 1, STAFF);
    await rpc(f.db, 'certificate_rule_save($1,$2,$3,$4,$5,$6)', ['course', f.course.id, 9000, true, true, 'Stricter rule for this course']);
    await asAnon(f.db);
    assert.deepEqual((await rpc(f.db, 'training_course_page_extras($1,$2)', ['product-course', f.offering.id])).certificate, { attendance_bps: 9000, assessments: true, assignments: true });
  } finally { await f.db.close(); }
});

/** A second published course with one published batch, to prove a batch of another course is never described under this course. */
async function otherCourseOffering(f: Fixture) {
  await asUser(f.db, 2, STAFF);
  const save = (entity: string, payload: object) => rpc(f.db, 'training_save($1,$2,0)', [entity, JSON.stringify(payload)]);
  let course = await save('course', { slug: 'other-course', title: 'Other course', summary: 'Another course.', outcomes: ['Learn'], audience: 'Learners', prerequisites: '', category_id: f.course.category_id });
  course = await rpc(f.db, 'training_transition($1,$2,$3,$4)', ['course', course.id, course.version, 'published']);
  let offering = await save('offering', { course_id: course.id, starts_at: '2099-02-10T09:00:00Z', ends_at: '2099-02-10T13:00:00Z', registration_opens_at: '2020-01-01T00:00:00Z',
    registration_closes_at: '2099-02-09T23:00:00Z', delivery_mode: 'online', location: '', price_halalas: 0, capacity: 5, attendance_threshold_bps: 6000, completion_requirements: 'Attend.' });
  await save('session', { offering_id: offering.id, title: 'S1', starts_at: '2099-02-10T09:00:00Z', ends_at: '2099-02-10T11:00:00Z', active: true });
  offering = (await rpc(f.db, 'training_workspace()')).offerings.find((item: { id: string }) => item.id === offering.id);
  offering = await rpc(f.db, 'training_assign_trainer($1,$2,true,$3)', [offering.id, f.trainer.id, offering.version]);
  await rpc(f.db, 'training_transition($1,$2,$3,$4)', ['offering', offering.id, offering.version, 'published']);
  return offering.id as string;
}

test('the page extras are for published courses and published, upcoming batches of that course only', async () => {
  const f = await productFixture();
  try {
    await asAnon(f.db);
    assert.equal(await rpc(f.db, 'training_course_page_extras($1,null)', ['no-such-course']), null);
    const wrong = await rpc(f.db, 'training_course_page_extras($1,$2)', ['product-course', '00000000-0000-4000-8000-000000000999']);
    assert.deepEqual([wrong.certificate, wrong.descriptions], [null, {}]);
    const foreign = await otherCourseOffering(f);
    await asAnon(f.db);
    assert.equal((await rpc(f.db, 'training_course_page_extras($1,$2)', ['product-course', foreign])).certificate, null, 'a batch of another course is not described here');
    for (const slug of ['', 'Bad Slug', 'x'.repeat(121)]) await assert.rejects(() => rpc(f.db, 'training_course_page_extras($1,null)', [slug]), code('22023'));
    await asUser(f.db, 2, STAFF);
    await rpc(f.db, 'training_transition($1,$2,$3,$4)', ['offering', f.offering.id, (await rpc(f.db, 'training_workspace()')).offerings[0].version, 'closed']);
    await asAnon(f.db);
    assert.deepEqual((await rpc(f.db, 'training_course_page_extras($1,$2)', ['product-course', f.offering.id])).certificate, null, 'a closed batch is not public');
  } finally { await f.db.close(); }
});
