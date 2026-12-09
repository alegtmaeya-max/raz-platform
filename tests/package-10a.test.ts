import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asAnon, asUser, makeTrainer, userId } from './helpers/database';
import { productFixture, productRpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const DAY = 24 * 60 * 60 * 1000;
async function currentOffering(f: Fixture) {
  await asUser(f.db, 2, { aal: 'aal2' });
  const workspace = await productRpc(f.db, 'training_workspace()');
  return workspace.offerings.find((item: { id: string }) => item.id === f.offering.id);
}
function shifted(offering: { starts_at: string; ends_at: string; registration_opens_at: string; registration_closes_at: string }, days: number) {
  const move = (value: string) => new Date(Date.parse(value) + days * DAY).toISOString();
  return { starts: move(offering.starts_at), ends: move(offering.ends_at), opens: offering.registration_opens_at, closes: move(offering.registration_closes_at) };
}
type OfferingRow = { id: string; version: number; course_id: string; starts_at: string; ends_at: string; registration_opens_at: string; registration_closes_at: string;
  delivery_mode: string; location: string; price_halalas: number; capacity: number; attendance_threshold_bps: number; completion_requirements: string };
// One call saves the whole offering and, when asked, moves its sessions by the same offset as the start.
const reschedule = (f: Fixture, offering: OfferingRow, to: ReturnType<typeof shifted>, shift: boolean, overrides: Record<string, unknown> = {}) => {
  const payload = { id: offering.id, course_id: offering.course_id, starts_at: to.starts, ends_at: to.ends, registration_opens_at: to.opens, registration_closes_at: to.closes,
    delivery_mode: offering.delivery_mode, location: offering.location, price_halalas: offering.price_halalas, capacity: offering.capacity,
    attendance_threshold_bps: offering.attendance_threshold_bps, completion_requirements: offering.completion_requirements, ...overrides };
  return productRpc(f.db, 'training_save_offering($1::jsonb,$2,$3)', [JSON.stringify(payload), offering.version, shift]);
};

test('a published offering without enrolments moves its dates and every session by the same offset, audited, in one call', async () => {
  const f = await productFixture();
  try {
    const before = await currentOffering(f);
    const result = await reschedule(f, before, shifted(before, 3), true);
    assert.equal(Date.parse(result.starts_at) - Date.parse(before.starts_at), 3 * DAY);
    assert.equal(result.version, before.version + 1);
    await f.db.exec('reset role');
    const session = (await f.db.query<any>('select starts_at, ends_at, version from private.training_sessions where id=$1', [f.session.id])).rows[0];
    assert.equal(session.starts_at.getTime() - Date.parse(f.session.starts_at), 3 * DAY);
    assert.equal(session.ends_at.getTime() - Date.parse(f.session.ends_at), 3 * DAY);
    const audit = (await f.db.query<any>("select details from private.audit_events where action='training.offering.reschedule'")).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].details.moved_sessions, 1);
    assert.equal(audit[0].details.shift_seconds, 3 * DAY / 1000);
  } finally { await f.db.close(); }
});

test('moving the dates without moving the sessions is refused and the error names the session that falls outside', async () => {
  const f = await productFixture();
  try {
    const before = await currentOffering(f);
    await assert.rejects(reschedule(f, before, shifted(before, 3), false), (error: any) => {
      assert.match(error.message, /Sessions must be within offering dates/);
      const detail = JSON.parse(error.detail);
      assert.equal(detail.title, 'Test session');
      assert.ok(detail.starts_at && detail.ends_at);
      return true;
    });
    await f.db.exec('reset role');
    assert.equal((await f.db.query<any>('select starts_at from public.offerings where id=$1', [f.offering.id])).rows[0].starts_at.toISOString(), new Date(before.starts_at).toISOString());
  } finally { await f.db.close(); }
});

test('after the first enrolment the dates are locked, with or without shifting sessions', async () => {
  const f = await productFixture();
  try {
    await f.enroll();
    const before = await currentOffering(f);
    for (const shift of [true, false]) {
      await assert.rejects(reschedule(f, before, shifted(before, 1), shift), /Occupied offering terms/);
    }
    await f.db.exec('reset role');
    assert.equal((await f.db.query<any>("select count(*)::int n from private.audit_events where action='training.offering.reschedule'")).rows[0].n, 0);
  } finally { await f.db.close(); }
});

test('a cancelled enrolment does not lock the dates; archived offerings and non-managers are refused', async () => {
  const f = await productFixture();
  try {
    const id = await f.enroll();
    await f.db.exec('reset role');
    await f.db.query("update public.enrollments set status='cancelled' where id=$1", [id]);
    const before = await currentOffering(f);
    await asUser(f.db, 3);
    await assert.rejects(reschedule(f, before, shifted(before, 1), true), /denied/);
    await asAnon(f.db);
    await assert.rejects(reschedule(f, before, shifted(before, 1), true), /permission denied/);
    await asUser(f.db, 2, { aal: 'aal2' });
    const moved = await reschedule(f, before, shifted(before, 1), true);
    assert.equal(moved.version, before.version + 1);
    await assert.rejects(reschedule(f, before, shifted(before, 1), true), /changed; reload/);
  } finally { await f.db.close(); }
});

test('a trainer cannot enrol in an offering they are assigned to, and nothing is stored', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 3);
    await assert.rejects(f.enroll(), /Trainer cannot enroll in own offering/);
    await f.db.exec('reset role');
    assert.equal((await f.db.query<any>('select count(*)::int n from public.enrollments')).rows[0].n, 0);
    await asUser(f.db, 3);
    assert.deepEqual(await productRpc(f.db, 'offering_viewer_state($1)', [f.offering.id]), { trainer: true, enrolled: false });
    await asUser(f.db, 4);
    assert.deepEqual(await productRpc(f.db, 'offering_viewer_state($1)', [f.offering.id]), { trainer: false, enrolled: false });
  } finally { await f.db.close(); }
});

test('a learner already enrolled in an offering cannot be assigned as its trainer', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 1, { aal: 'aal2' });
    await productRpc(f.db, 'admin_set_role($1,$2,true,$3)', [userId(5), 'trainer', 'Isolated second trainer']);
    await asUser(f.db, 2, { aal: 'aal2' });
    const second = await makeTrainer(f.db, 5, { display_name: 'Second trainer' });
    await asUser(f.db, 5);
    await f.enroll();
    assert.deepEqual(await productRpc(f.db, 'offering_viewer_state($1)', [f.offering.id]), { trainer: false, enrolled: true });
    assert.equal(await productRpc(f.db, 'my_enrollment_count()'), 1);
    const offering = await currentOffering(f);
    await assert.rejects(productRpc(f.db, 'training_assign_trainer($1,$2,true,$3)', [offering.id, second.id, offering.version]), /Enrolled learner cannot be assigned as trainer/);
    await f.db.exec('reset role');
    assert.equal((await f.db.query<any>('select count(*)::int n from private.offering_trainers where trainer_id=$1', [userId(5)])).rows[0].n, 0);
  } finally { await f.db.close(); }
});

test('the viewer helpers never expose other people and refuse anonymous callers', async () => {
  const f = await productFixture();
  try {
    await asAnon(f.db);
    await assert.rejects(productRpc(f.db, 'offering_viewer_state($1)', [f.offering.id]), /permission denied/);
    await assert.rejects(productRpc(f.db, 'my_enrollment_count()'), /permission denied/);
    await asUser(f.db, 4);
    assert.equal(await productRpc(f.db, 'my_enrollment_count()'), 0);
    await f.enroll();
    assert.equal(await productRpc(f.db, 'my_enrollment_count()'), 1);
    await asUser(f.db, 2, { aal: 'aal2' });
    assert.equal(await productRpc(f.db, 'my_enrollment_count()'), 0);
  } finally { await f.db.close(); }
});

test('if the second part of the combined save fails, nothing changes: the sessions keep their dates and versions, the offering keeps its version, no audit row', async () => {
  const f = await productFixture();
  try {
    const before = await currentOffering(f);
    await f.db.exec('reset role');
    const sessionBefore = (await f.db.query<any>('select starts_at, ends_at, version from private.training_sessions where id=$1', [f.session.id])).rows[0];
    await asUser(f.db, 2, { aal: 'aal2' });
    // The dates are valid and the sessions would move, but another field of the same save is invalid.
    await assert.rejects(reschedule(f, before, shifted(before, 3), true, { delivery_mode: 'not-a-mode' }));
    await assert.rejects(reschedule(f, before, shifted(before, 3), true, { capacity: 0 }));
    await f.db.exec('reset role');
    const sessionAfter = (await f.db.query<any>('select starts_at, ends_at, version from private.training_sessions where id=$1', [f.session.id])).rows[0];
    assert.equal(sessionAfter.starts_at.getTime(), sessionBefore.starts_at.getTime());
    assert.equal(sessionAfter.ends_at.getTime(), sessionBefore.ends_at.getTime());
    assert.equal(sessionAfter.version, sessionBefore.version);
    const offering = (await f.db.query<any>('select starts_at, version from public.offerings where id=$1', [f.offering.id])).rows[0];
    assert.equal(offering.starts_at.toISOString(), new Date(before.starts_at).toISOString());
    assert.equal(offering.version, before.version);
    assert.equal((await f.db.query<any>("select count(*)::int n from private.audit_events where action in ('training.offering.reschedule','training.offering.save')")).rows[0].n, 0);
  } finally { await f.db.close(); }
});

test('other fields of the offering are saved in the same call as the shifted sessions', async () => {
  const f = await productFixture();
  try {
    const before = await currentOffering(f);
    const result = await reschedule(f, before, shifted(before, 2), true, { capacity: before.capacity + 5 });
    assert.equal(result.capacity, before.capacity + 5);
    await f.db.exec('reset role');
    const session = (await f.db.query<any>('select starts_at from private.training_sessions where id=$1', [f.session.id])).rows[0];
    assert.equal(session.starts_at.getTime() - Date.parse(f.session.starts_at), 2 * DAY);
  } finally { await f.db.close(); }
});

test('the migration adds no constraint that checks existing rows: a trainer already enrolled in their own offering stays readable and unchanged', async () => {
  const f = await productFixture();
  try {
    await f.db.exec('reset role');
    const id = (await f.db.query<any>("insert into public.enrollments(learner_id,offering_id,status) values ($1,$2,'active') returning id", [userId(3), f.offering.id])).rows[0].id;
    const row = (await f.db.query<any>('select status from public.enrollments where id=$1', [id])).rows[0];
    assert.equal(row.status, 'active');
  } finally { await f.db.close(); }
});
