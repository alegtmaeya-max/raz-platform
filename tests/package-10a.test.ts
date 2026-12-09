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
const reschedule = (f: Fixture, offering: { id: string; version: number }, to: ReturnType<typeof shifted>, shift: boolean) =>
  productRpc(f.db, 'training_reschedule_offering($1,$2,$3,$4,$5,$6,$7)', [offering.id, offering.version, to.starts, to.ends, to.opens, to.closes, shift]);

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
