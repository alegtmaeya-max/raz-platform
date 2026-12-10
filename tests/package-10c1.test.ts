import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asAnon, asUser, createUser, userId } from './helpers/database';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const name = (db: Fixture['db'], n: number, value: string, phone?: string) => db.query('update public.profiles set full_name=$2, phone=$3 where id=$1', [userId(n), value, phone ?? null]);

/** Extra trainees (users 6..9) plus the fixture learner (4), enrolled in different ways; everything as the owner (reset role). */
async function population(f: Fixture) {
  const enrollment = await f.enroll();
  await f.db.exec('reset role');
  for (const n of [6, 7, 8, 9]) await createUser(f.db, n);
  await name(f.db, 4, 'سارة العتيبي', '+966501111111');
  await name(f.db, 6, 'أحمد المطيري', '+966502222222');
  await name(f.db, 7, 'خالد الحربي');
  await name(f.db, 8, 'ليلى القحطاني');
  await name(f.db, 9, 'منى الشهري');
  await f.db.query("insert into public.enrollments(learner_id,offering_id,status) values($1,$2,'active'),($3,$2,'cancelled')", [userId(6), f.offering.id, userId(7)]);
  return enrollment;
}
const admin = (f: Fixture) => asUser(f.db, 2, { aal: 'aal2' });
const list = (f: Fixture, args: Record<string, unknown> = {}) => {
  const a = { search_text: '', course_filter: null, offering_filter: null, status_filter: '', cursor_name: null, cursor_id: null, page_size: 25, ...args };
  return rpc(f.db, 'learners_list($1,$2,$3,$4,$5,$6,$7)', [a.search_text, a.course_filter, a.offering_filter, a.status_filter, a.cursor_name, a.cursor_id, a.page_size]);
};

test('the list shows trainees only, searches name/e-mail/phone, and filters by course, offering and enrolment status', async () => {
  const f = await productFixture();
  try {
    await population(f);
    await admin(f);
    const all = await list(f);
    assert.equal(all.total, 6, 'users 4..9 are trainees; staff (1, 2, 3) are not listed');
    assert.ok(all.learners.every((l: { user_id: string }) => ![1, 2, 3].map(userId).includes(l.user_id)));
    const byName = await list(f, { search_text: 'المطيري' });
    assert.deepEqual(byName.learners.map((l: { full_name: string }) => l.full_name), ['أحمد المطيري']);
    assert.deepEqual((await list(f, { search_text: '+966501111111' })).learners.map((l: { full_name: string }) => l.full_name), ['سارة العتيبي'], 'phone');
    assert.equal((await list(f, { search_text: 'fixture9@' })).total, 1, 'e-mail');
    assert.equal((await list(f, { search_text: '%' })).total, 0, 'a wildcard is not a wildcard');
    assert.equal((await list(f, { offering_filter: f.offering.id })).total, 3, 'enrolled in the offering (any status)');
    assert.equal((await list(f, { course_filter: f.course.id, status_filter: 'active' })).total, 2);
    assert.deepEqual((await list(f, { status_filter: 'cancelled' })).learners.map((l: { full_name: string }) => l.full_name), ['خالد الحربي']);
    const row = (await list(f, { search_text: 'سارة' })).learners[0];
    assert.equal(row.enrollments, 1);
    assert.equal(row.certificates, 0);
    assert.ok(row.last_activity, 'the enrolment counts as activity');
    assert.equal((await list(f)).options.courses[0].id, f.course.id);
  } finally { await f.db.close(); }
});

test('cursor pagination walks every learner exactly once, in a stable order', async () => {
  const f = await productFixture();
  try {
    await population(f);
    await admin(f);
    const seen: string[] = [];
    let cursor: { name: string; id: string } | null = null, pages = 0;
    do {
      const page = await list(f, { page_size: 2, cursor_name: cursor?.name ?? null, cursor_id: cursor?.id ?? null });
      assert.ok(page.learners.length <= 2);
      seen.push(...page.learners.map((l: { user_id: string }) => l.user_id));
      cursor = page.next; pages++;
      assert.equal(page.has_more, cursor !== null);
    } while (cursor && pages < 10);
    assert.equal(pages, 3);
    assert.equal(seen.length, 6);
    assert.equal(new Set(seen).size, 6, 'no learner appears twice');
    await assert.rejects(list(f, { cursor_name: 'x', cursor_id: null }), { code: '22023' });
    await assert.rejects(list(f, { page_size: 101 }), { code: '22023' });
    await assert.rejects(list(f, { status_filter: 'weird' }), { code: '22023' });
  } finally { await f.db.close(); }
});

test('only registrations.manage reads the list, a learner page or the export', async () => {
  const f = await productFixture();
  try {
    const enrollment = await population(f);
    await asUser(f.db, 1, { aal: 'aal2' });
    await rpc(f.db, 'admin_set_role($1,$2,true,$3)', [userId(5), 'support', 'Support account without registrations.manage']);
    for (const n of [3, 5, 4, 7]) {
      await asUser(f.db, n, { aal: n === 4 || n === 7 ? 'aal1' : 'aal2' });
      await assert.rejects(list(f), { code: '42501' });
      await assert.rejects(rpc(f.db, 'learner_detail($1)', [userId(4)]), { code: '42501' });
      await assert.rejects(rpc(f.db, 'learners_export()'), { code: '42501' });
    }
    await asAnon(f.db);
    await assert.rejects(list(f));
    await admin(f);
    assert.equal((await list(f)).total, 5, 'user 5 became a support account in this test, so is no longer a trainee');
    assert.ok(enrollment);
    // The administrator's own account and the trainer are not learners.
    await assert.rejects(rpc(f.db, 'learner_detail($1)', [userId(3)]), { code: '22023' });
    await assert.rejects(rpc(f.db, 'learner_detail($1)', ['99999999-9999-4999-8999-999999999999']), { code: '22023' });
  } finally { await f.db.close(); }
});

test('the learner page gathers enrolments, attendance, activities, certificates and tickets', async () => {
  const f = await productFixture();
  try {
    const enrollment = await population(f);
    await f.db.exec('reset role');
    const session = (await f.db.query<{ version: number }>('select version from private.training_sessions where id=$1', [f.session.id])).rows[0];
    await f.db.query('insert into private.learning_attendance(enrollment_id,session_id,intervals,attended_seconds,scheduled_seconds,session_version) values($1,$2,$3,5400,7200,$4)',
      [enrollment, f.session.id, JSON.stringify([{ start: 1, end: 5401 }]), session.version]);
    await f.db.query("insert into private.support_tickets(id,owner_id,subject) values(gen_random_uuid(),$1,'سؤال عن موعد الدفعة')", [userId(4)]);
    await admin(f);
    const detail = await rpc(f.db, 'learner_detail($1)', [userId(4)]);
    assert.equal(detail.profile.full_name, 'سارة العتيبي');
    assert.equal(detail.profile.phone, '+966501111111');
    assert.equal(detail.enrollments.length, 1);
    const e = detail.enrollments[0];
    assert.equal(e.course_title, 'Product course');
    assert.equal(e.attendance[0].recorded, true);
    assert.equal(e.attendance[0].attended_seconds, 5400);
    assert.equal(e.attendance[0].scheduled_seconds, 7200);
    assert.deepEqual(e.certificates, []);
    assert.equal(detail.tickets.length, 1);
    assert.equal(detail.tickets[0].subject, 'سؤال عن موعد الدفعة');
    // A learner without enrolments or tickets still has a page.
    const empty = await rpc(f.db, 'learner_detail($1)', [userId(9)]);
    assert.deepEqual(empty.enrollments, []);
  } finally { await f.db.close(); }
});

test('the export carries the same filters as the list, is audited with them, and is rate limited', async () => {
  const f = await productFixture();
  try {
    await population(f);
    await admin(f);
    const exported = await rpc(f.db, 'learners_export($1,$2,$3,$4)', ['', null, f.offering.id, 'active']);
    const rows = exported.rows;
    assert.equal(exported.truncated, false);
    assert.equal(exported.total, 2);
    assert.equal(rows.length, (await list(f, { offering_filter: f.offering.id, status_filter: 'active' })).total);
    assert.equal(rows.length, 2);
    await f.db.exec('reset role');
    const logged = (await f.db.query<{ details: Record<string, unknown> }>("select details from private.audit_events where action='learners.export'")).rows;
    assert.equal(logged.length, 1);
    assert.equal(logged[0].details.rows, 2);
    assert.equal(logged[0].details.offering_id, f.offering.id);
    assert.equal(logged[0].details.status, 'active');
    assert.equal(logged[0].details.truncated, false);
    await admin(f);
    for (let i = 0; i < 4; i++) await rpc(f.db, 'learners_export()');
    await assert.rejects(rpc(f.db, 'learners_export()'), { code: 'PT429' });
  } finally { await f.db.close(); }
});

test('a staff member or trainer who is enrolled in a course is listed with their role; one who is not enrolled stays out', async () => {
  const f = await productFixture();
  try {
    await population(f);
    await f.db.exec('reset role');
    await f.db.query("insert into public.enrollments(learner_id,offering_id,status) values($1,$2,'active')", [userId(3), f.offering.id]);
    await admin(f);
    const all = await list(f);
    assert.equal(all.total, 7, 'six trainees plus the enrolled trainer');
    const staff = all.learners.filter((l: { staff_roles: string[] }) => l.staff_roles.length > 0);
    assert.deepEqual(staff.map((l: { user_id: string; staff_roles: string[] }) => [l.user_id, l.staff_roles]), [[userId(3), ['trainer']]]);
    assert.ok(all.learners.every((l: { user_id: string }) => ![1, 2].map(userId).includes(l.user_id)), 'staff with no enrolment are still not listed');
    assert.equal((await list(f, { offering_filter: f.offering.id })).total, 4, 'the enrolled trainer is found through the offering filter too');
    const detail = await rpc(f.db, 'learner_detail($1)', [userId(3)]);
    assert.deepEqual(detail.profile.staff_roles, ['trainer']);
    assert.equal(detail.enrollments.length, 1);
    await assert.rejects(rpc(f.db, 'learner_detail($1)', [userId(2)]), { code: '22023' }, 'an administrator with no enrolment is not a learner');
    const exported = await rpc(f.db, 'learners_export()');
    assert.ok(exported.rows.some((r: { user_id: string; staff_roles: string[] }) => r.user_id === userId(3) && r.staff_roles[0] === 'trainer'));
  } finally { await f.db.close(); }
});

test('an export that hits the cap says so, in the result and in the audit', async () => {
  const f = await productFixture();
  try {
    await population(f);
    await f.db.exec('reset role');
    await f.db.exec("create or replace function private.learners_export_cap() returns integer language sql immutable set search_path='' as $$select 3$$");
    await admin(f);
    const exported = await rpc(f.db, 'learners_export()');
    assert.equal(exported.rows.length, 3);
    assert.equal(exported.total, 6);
    assert.equal(exported.truncated, true);
    await f.db.exec('reset role');
    const logged = (await f.db.query<{ details: Record<string, unknown> }>("select details from private.audit_events where action='learners.export'")).rows;
    assert.equal(logged[0].details.truncated, true);
    assert.equal(logged[0].details.total, 6);
    assert.equal(logged[0].details.rows, 3);
  } finally { await f.db.close(); }
});
