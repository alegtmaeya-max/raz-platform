import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asUser, userId } from './helpers/database';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const MIN = 60_000;
/** Puts the fixture's session at an exact distance from now (direct SQL as the owner; nothing is delivered yet so the guard is silent). */
async function placeSession(f: Fixture, startOffsetMin: number, lengthMin: number) {
  await f.db.exec('reset role');
  await f.db.query("update private.training_sessions set starts_at=date_trunc('second',clock_timestamp())+($1||' minutes')::interval, ends_at=date_trunc('second',clock_timestamp())+($1||' minutes')::interval+($2||' minutes')::interval where id=$3",
    [String(startOffsetMin), String(lengthMin), f.session.id]);
}
const asTrainer = (f: Fixture) => asUser(f.db, 3, { aal: 'aal2' });
const audit = async (f: Fixture, action: string) => {
  await f.db.exec('reset role');
  return (await f.db.query<{ details: Record<string, any>; reason: string }>('select details, reason from private.audit_events where action=$1 order by created_at', [action])).rows;
};

test('start opens 15 minutes before the session, only for the assigned trainer, once, and uses the server clock', async () => {
  const f = await productFixture();
  try {
    await asTrainer(f);
    await assert.rejects(rpc(f.db, 'session_start($1)', [f.session.id]), { code: '23514' }, 'the session is years away');
    await placeSession(f, 16, 60);
    await asTrainer(f);
    await assert.rejects(rpc(f.db, 'session_start($1)', [f.session.id]), { code: '23514' }, '16 minutes before is too early');
    await placeSession(f, 14, 60);
    // Another staff member, an administrator and a learner are not "the trainer".
    for (const n of [2, 4, 1]) { await asUser(f.db, n, { aal: n === 4 ? 'aal1' : 'aal2' }); await assert.rejects(rpc(f.db, 'session_start($1)', [f.session.id]), { code: '42501' }); }
    await asTrainer(f);
    const started = await rpc(f.db, 'session_start($1)', [f.session.id]);
    assert.equal(started.trainer_user_id, userId(3));
    assert.ok(Math.abs(Date.parse(started.started_at) - Date.now()) < 60_000, 'the stored time is the server clock');
    await assert.rejects(rpc(f.db, 'session_start($1)', [f.session.id]), { code: '23514' }, 'a session starts once');
    const logged = await audit(f, 'session.delivery_started');
    assert.equal(logged.length, 1);
    assert.equal(logged[0].details.session_id, f.session.id);
    // After the session ended no start is possible.
    const other = await productFixture();
    try {
      await placeSession(other, -120, 60);
      await asTrainer(other);
      await assert.rejects(rpc(other.db, 'session_start($1)', [other.session.id]), { code: '23514' });
    } finally { await other.db.close(); }
  } finally { await f.db.close(); }
});

test('ending early needs a confirmation and is recorded; the record is permanent and only an administrator corrects it', async () => {
  const f = await productFixture();
  try {
    await placeSession(f, -10, 60);
    await asTrainer(f);
    await assert.rejects(rpc(f.db, 'session_end($1,true,null)', [f.session.id]), { code: '23514' }, 'not started');
    await rpc(f.db, 'session_start($1)', [f.session.id]);
    await assert.rejects(rpc(f.db, 'session_end($1,false,$2)', [f.session.id, 'left early']), { code: '22023' }, 'early end must be confirmed');
    const ended = await rpc(f.db, 'session_end($1,true,$2)', [f.session.id, 'Venue closed early']);
    assert.equal(ended.ended_early, true);
    assert.equal(ended.end_note, 'Venue closed early');
    await assert.rejects(rpc(f.db, 'session_end($1,true,null)', [f.session.id]), { code: '23514' }, 'a trainer cannot reopen or end twice');
    // The state shown on the pages.
    const view = await rpc(f.db, 'offering_deliveries($1)', [f.offering.id]);
    assert.equal(view.sessions[0].status, 'ended_early');
    assert.equal(view.sessions[0].trainer_name, 'Test trainer');
    assert.equal(view.sessions[0].can_start, false);
    assert.equal(view.can_correct, false);
    // Direct changes are refused: no delete, no edit of an ended record.
    await f.db.exec('reset role');
    await assert.rejects(f.db.query('delete from private.session_deliveries'), /permanent/);
    await assert.rejects(f.db.query("update private.session_deliveries set ended_early=false"), /administrator/);
    await assert.rejects(f.db.query('truncate private.session_deliveries'));
    // The trainer cannot correct; an administrator can, with a reason, and each version is kept.
    await asTrainer(f);
    await assert.rejects(rpc(f.db, 'session_delivery_correct($1,now(),now(),null,null,$2)', [f.session.id, 'Trainer tries']), { code: '42501' });
    await asUser(f.db, 2, { aal: 'aal2' });
    const row = (await rpc(f.db, 'offering_deliveries($1)', [f.offering.id])).sessions[0];
    assert.equal((await rpc(f.db, 'offering_deliveries($1)', [f.offering.id])).can_correct, true);
    await assert.rejects(rpc(f.db, 'session_delivery_correct($1,$2,$3,null,null,$4)', [f.session.id, row.started_at, row.ended_at, 'x'.repeat(501)]), { code: '22023' });
    // A correction cannot invent a future time.
    await assert.rejects(rpc(f.db, 'session_delivery_correct($1,$2,$3,null,null,$4)', [f.session.id, row.started_at, new Date(Date.now() + 30 * MIN).toISOString(), 'Future end']), { code: '22023' });
    const fixed = await rpc(f.db, 'session_delivery_correct($1,$2,$3,null,$4,$5)', [f.session.id, new Date(Date.parse(row.started_at) - 20 * MIN).toISOString(), new Date(Date.parse(row.started_at) - 5 * MIN).toISOString(), 'Ended after fifteen minutes', 'Trainer confirmed the real times']);
    assert.equal(fixed.version, 3);
    assert.equal(fixed.ended_early, true);
    assert.equal(fixed.end_note, 'Ended after fifteen minutes');
    await f.db.exec('reset role');
    assert.equal((await f.db.query<{ n: number }>('select count(*)::int n from private.session_delivery_revisions where session_id=$1', [f.session.id])).rows[0].n, 3);
    assert.equal((await audit(f, 'session.delivery_corrected')).length, 1);
    assert.equal((await audit(f, 'session.delivery_ended'))[0].details.ended_early, true);
  } finally { await f.db.close(); }
});

test('a delivered session keeps its times, and moving sessions into the past is refused', async () => {
  const f = await productFixture();
  try {
    await placeSession(f, 1, 60);
    await asTrainer(f);
    await rpc(f.db, 'session_start($1)', [f.session.id]);
    await f.db.exec('reset role');
    await assert.rejects(f.db.query("update private.training_sessions set starts_at=starts_at+interval '1 hour' where id=$1", [f.session.id]), /cannot change/);
    // A second offering state: shifting into the past is refused before anything moves.
    const fresh = await productFixture();
    try {
      await asUser(fresh.db, 2, { aal: 'aal2' });
      const offering = (await rpc(fresh.db, 'training_workspace()')).offerings.find((o: { id: string }) => o.id === fresh.offering.id);
      const day = 86_400_000, back = 40_000 * day;
      const move = (value: string, by: number) => new Date(Date.parse(value) - by).toISOString();
      const payload = { id: offering.id, course_id: offering.course_id, starts_at: move(offering.starts_at, back), ends_at: move(offering.ends_at, back), registration_opens_at: offering.registration_opens_at,
        registration_closes_at: move(offering.registration_closes_at, back), delivery_mode: offering.delivery_mode, location: offering.location, price_halalas: offering.price_halalas,
        capacity: offering.capacity, attendance_threshold_bps: offering.attendance_threshold_bps, completion_requirements: offering.completion_requirements };
      await assert.rejects(rpc(fresh.db, 'training_save_offering($1::jsonb,$2,true)', [JSON.stringify(payload), offering.version]), /into the past/);
      await fresh.db.exec('reset role');
      const unchanged = (await fresh.db.query<{ starts_at: Date }>('select starts_at from private.training_sessions where id=$1', [fresh.session.id])).rows[0];
      assert.equal(unchanged.starts_at.getTime(), Date.parse(fresh.session.starts_at));
    } finally { await fresh.db.close(); }
  } finally { await f.db.close(); }
});

test('an early end measures attendance up to the actual end, and only for certificates not yet issued; expired attempts count like submitted ones', async () => {
  const f = await productFixture();
  try {
    const enrollment = await f.enroll();
    // The session ran 09:00-11:00 two hours ago; the learner was present for 45 of the 55 minutes the trainer actually taught.
    await placeSession(f, -240, 120);
    await f.db.exec('reset role');
    const session = (await f.db.query<{ starts_at: Date; version: number }>('select starts_at, version from private.training_sessions where id=$1', [f.session.id])).rows[0];
    await f.db.query('insert into private.learning_attendance(enrollment_id,session_id,intervals,attended_seconds,scheduled_seconds,session_version) values($1,$2,$3,$4,7200,$5)',
      [enrollment, f.session.id, JSON.stringify([{ start: 1, end: 2701 }]), 45 * 60, session.version]);
    const eligibility = async () => { await f.db.exec('reset role'); return (await f.db.query<{ r: any }>('select private.certificate_eligibility($1) r', [enrollment])).rows[0].r; };
    const before = await eligibility();
    assert.equal(before.scheduled_seconds, 7200);
    assert.equal(before.meets_attendance, false, '45 of 120 minutes is not enough');
    // The administrator records that the trainer ended 55 minutes after the start.
    await asUser(f.db, 2, { aal: 'aal2' });
    await rpc(f.db, 'session_delivery_correct($1,$2,$3,$4,$5,$6)', [f.session.id, session.starts_at.toISOString(), new Date(session.starts_at.getTime() + 55 * MIN).toISOString(), f.trainer.user_id, 'Ended early', 'The trainer reported the early end on the day']);
    const after = await eligibility();
    assert.equal(after.scheduled_seconds, 55 * 60, 'the measured length is start → actual end');
    assert.equal(after.attended_seconds, 45 * 60);
    assert.equal(after.meets_attendance, true, '45 of 55 minutes is 81.8%');
    // Attended time beyond the actual end is capped, so the rate can never exceed 100%.
    await f.db.exec('reset role');
    await f.db.query('update private.learning_attendance set attended_seconds=6000, intervals=$1 where session_id=$2', [JSON.stringify([{ start: 1, end: 6001 }]), f.session.id]);
    assert.equal((await eligibility()).attended_seconds, 55 * 60);
    // Quiz attempts that ended by time count with submitted ones.
    await asUser(f.db, 3, { aal: 'aal2' });
    const assessment = await rpc<string>(f.db, 'assessment_publish($1,$2,$3,$4,20,2,5000,$5,$6)', [f.offering.id, 'Timed check', 'Read', JSON.stringify([{ text: 'Pick the right one', choices: ['A', 'B'], correct: 0 }]), '2020-01-01', '2098-01-01']);
    await f.db.exec('reset role');
    await f.db.query("insert into private.learning_attempts(assessment_id,enrollment_id,attempt_number,started_at,deadline,status,answers,correct_count,total_count,passed,submitted_at) values($1,$2,1,now()-interval '2 hours',now()-interval '1 hour','expired','[]',1,1,true,now()-interval '1 hour')", [assessment, enrollment]);
    const counted = await eligibility();
    assert.equal(counted.assessments_total, 1);
    assert.equal(counted.assessments_passed, 1, 'a passed attempt whose time ended still counts');
    await asUser(f.db, 3, { aal: 'aal2' });
    const results = await rpc(f.db, 'activity_results($1,$2)', ['assessment', assessment]);
    assert.equal(results.questions[0].answered, 1, 'the per-question rate uses the same attempts as the learner table');
  } finally { await f.db.close(); }
});

test('the roster is read, searched and exported only by the trainer assigned to that offering, and each export is audited', async () => {
  const f = await productFixture();
  try {
    const enrollment = await f.enroll();
    await f.db.exec('reset role');
    await f.db.query("update public.profiles set phone='+966501234567' where id=$1", [userId(4)]);
    await asTrainer(f);
    const roster = await rpc(f.db, 'trainer_roster($1)', [f.offering.id]);
    assert.equal(roster.rows.length, 1);
    const row = roster.rows[0];
    assert.equal(row.enrollment_id, enrollment);
    assert.equal(row.full_name, 'Test learner');
    assert.match(row.email, /@/);
    assert.equal(row.phone, '+966501234567');
    assert.equal(row.status, 'active');
    assert.equal(row.attendance_percent, null, 'no session has ended yet');
    assert.equal(row.assignments_done, 0);
    // Administrators, learners and a trainer of another offering are refused by the database.
    for (const n of [1, 2, 4]) { await asUser(f.db, n, { aal: n === 4 ? 'aal1' : 'aal2' }); await assert.rejects(rpc(f.db, 'trainer_roster($1)', [f.offering.id]), { code: '42501' }); }
    await asUser(f.db, 1, { aal: 'aal2' });
    await rpc(f.db, 'admin_set_role($1,$2,true,$3)', [userId(5), 'trainer', 'Second trainer without this offering']);
    await asUser(f.db, 5, { aal: 'aal1' });
    await assert.rejects(rpc(f.db, 'trainer_roster($1)', [f.offering.id]), { code: '42501' });
    await assert.rejects(rpc(f.db, 'roster_export_log($1,3)', [f.offering.id]), { code: '42501' });
    await asTrainer(f);
    await rpc(f.db, 'roster_export_log($1,$2)', [f.offering.id, 1]);
    const logged = await audit(f, 'learning.roster_exported');
    assert.equal(logged.length, 1);
    assert.equal(logged[0].details.rows, 1);
  } finally { await f.db.close(); }
});

test('administrators see sessions whose time passed without a start, with the trainers, and nobody else does', async () => {
  const f = await productFixture();
  try {
    await placeSession(f, -180, 60);
    await asUser(f.db, 2, { aal: 'aal2' });
    const attention = await rpc(f.db, 'staff_attention()');
    assert.equal(attention.undelivered.length, 1);
    assert.equal(attention.undelivered[0].problem, 'not_started');
    assert.match(attention.undelivered[0].trainers, /Test trainer/);
    const status = (await rpc(f.db, 'offering_deliveries($1)', [f.offering.id])).sessions[0].status;
    assert.equal(status, 'not_delivered');
    await asTrainer(f);
    assert.deepEqual((await rpc(f.db, 'staff_attention()')).undelivered, [], 'a trainer gets no administrator list');
    // The administrator records the delivery the trainer forgot to start; the list empties.
    await asUser(f.db, 2, { aal: 'aal2' });
    const row = (await rpc(f.db, 'offering_deliveries($1)', [f.offering.id])).sessions[0];
    await assert.rejects(rpc(f.db, 'session_delivery_correct($1,$2,$3,$4,null,$5)', [f.session.id, row.starts_at, row.ends_at, randomUUID(), 'Unknown trainer']), { code: '22023' });
    await rpc(f.db, 'session_delivery_correct($1,$2,$3,$4,null,$5)', [f.session.id, row.starts_at, row.ends_at, f.trainer.user_id, 'Delivered; the trainer forgot to press start']);
    assert.deepEqual((await rpc(f.db, 'staff_attention()')).undelivered, []);
    assert.equal((await rpc(f.db, 'offering_deliveries($1)', [f.offering.id])).sessions[0].status, 'ended');
  } finally { await f.db.close(); }
});

test('an early end recorded after a certificate was issued does not change that certificate', async () => {
  const f = await productFixture();
  try {
    const enrollment = await f.enroll();
    await f.db.exec('reset role');
    await f.db.query("update private.training_sessions set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T10:00:00Z' where id=$1", [f.session.id]);
    await f.db.query('alter table public.offerings disable trigger user');
    await f.db.query("update public.offerings set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T13:00:00Z',registration_opens_at='2019-12-01T00:00:00Z',registration_closes_at='2019-12-31T00:00:00Z' where id=$1", [f.offering.id]);
    await f.db.query('alter table public.offerings enable trigger user');
    const start = Date.parse('2020-01-01T09:00:00Z') / 1000;
    await asUser(f.db, 3, { aal: 'aal2' });
    await rpc(f.db, 'learning_attendance_save($1,$2,$3,$4,$5)', [enrollment, f.session.id, JSON.stringify([{ start, end: start + 3600 }]), 0, 'Reviewed manual attendance']);
    await asUser(f.db, 2, { aal: 'aal2' });
    const cert = await rpc(f.db, 'certificate_issue($1,$2)', [enrollment, 'Completion reviewed against saved terms']);
    const snapshot = async () => { await f.db.exec('reset role'); return (await f.db.query<{ snapshot: any; status: string }>('select snapshot, status from private.certificates where id=$1', [cert.id])).rows[0]; };
    const before = await snapshot();
    // Recording that the trainer ended 30 minutes in changes the measured length for anyone not yet certified, not for this certificate.
    await asUser(f.db, 2, { aal: 'aal2' });
    await rpc(f.db, 'session_delivery_correct($1,$2,$3,$4,$5,$6)', [f.session.id, '2020-01-01T09:00:00Z', '2020-01-01T09:30:00Z', f.trainer.user_id, 'Ended early', 'Recorded after the fact']);
    await f.db.exec('reset role');
    const live = (await f.db.query<{ r: any }>('select private.certificate_eligibility($1) r', [enrollment])).rows[0].r;
    assert.equal(live.scheduled_seconds, 1800, 'live eligibility now measures to the actual end');
    const after = await snapshot();
    assert.deepEqual(after.snapshot, before.snapshot, 'the issued certificate snapshot is untouched');
    assert.equal(after.snapshot.eligibility.scheduled_seconds, 3600);
    assert.equal(after.status, 'issued');
  } finally { await f.db.close(); }
});
