import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asAnon, asUser, userId } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const root = async (f: Fixture) => { await f.db.exec('reset role'); };
const sql = async <T = any>(f: Fixture, text: string, params: unknown[] = []) => { await root(f); return (await f.db.query<T>(text, params)).rows; };
const ADMIN = { aal: 'aal2' as const };
const QUESTIONS = [{ text: 'Choose one correct answer', choices: ['First', 'Second', 'Third'], correct: 1 }];

async function publishAssignment(f: Fixture, due = '2098-01-01') {
  await asUser(f.db, 3, ADMIN);
  const id = randomUUID();
  await rpc(f.db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, f.offering.id, 'Task', 'Explain the approach.', '2020-01-01', due, 2, 15, 10]);
  return id;
}
async function publishAssessment(f: Fixture, until = '2098-06-01') {
  await asUser(f.db, 3, ADMIN);
  return rpc<string>(f.db, 'assessment_publish($1,$2,$3,$4,20,2,5000,$5,$6)', [f.offering.id, 'Quiz', 'Read carefully', JSON.stringify(QUESTIONS), '2020-01-01', until]);
}
const dashboard = (f: Fixture) => rpc(f.db, 'learner_dashboard()');
async function moveSession(f: Fixture, startMinutes: number, lengthMinutes = 60) {
  await root(f);
  await f.db.exec('set session_replication_role = replica');
  await f.db.query(`update public.offerings set starts_at=date_trunc('second',now())-interval '1 day',registration_opens_at=now()-interval '40 days',registration_closes_at=now()-interval '2 days' where id=$1`, [f.offering.id]);
  await f.db.query(`update private.training_sessions set starts_at=date_trunc('second',now())+($2::numeric*interval '1 minute'),ends_at=date_trunc('second',now())+($2::numeric*interval '1 minute')+($3::numeric*interval '1 minute') where id=$1`, [f.session.id, startMinutes, lengthMinutes]);
  await f.db.exec('set session_replication_role = origin');
}

test('the dashboard returns the learner own cards, deadlines and next session, and the progress agrees with learner_progress', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f);
    await db.exec(`update public.offerings set capacity=10 where id='${f.offering.id}'`);
    await asUser(db, 4); await f.enroll(); await asUser(db, 5); await f.enroll();
    const assignment = await publishAssignment(f); const assessment = await publishAssessment(f);

    await asUser(db, 4);
    let d = await dashboard(f);
    assert.equal(d.enrollments.length, 1);
    const card = d.enrollments[0];
    assert.equal(card.offering_id, f.offering.id);
    assert.deepEqual(card.assignments, { done: 0, total: 1 }); assert.deepEqual(card.assessments, { done: 0, total: 1 });
    assert.equal(card.attendance_percent, null, 'no finished session yet: no percentage, not 0');
    // Deadlines: the nearest first (assignment 2098-01, assessment 2098-06), and «continue» is the first undone one.
    assert.deepEqual(d.deadlines.map((x: any) => [x.kind, x.id]), [['assignment', assignment], ['assessment', assessment]]);
    assert.deepEqual([card.continue.kind, card.continue.id], ['assignment', assignment]);
    assert.equal(d.next_session.session_id, f.session.id);
    assert.equal(d.next_session.url, null, 'the session is far away: no link');

    // Submitting the assignment moves «continue» on to the assessment and the deadline list loses it.
    await rpc(db, 'assignment_write($1,$2,$3,0,true)', [assignment, randomUUID(), 'Answer']);
    d = await dashboard(f);
    assert.deepEqual(d.enrollments[0].assignments, { done: 1, total: 1 });
    assert.deepEqual([d.enrollments[0].continue.kind, d.enrollments[0].continue.id], ['assessment', assessment]);
    assert.deepEqual(d.deadlines.map((x: any) => x.kind), ['assessment']);
    const attempt = await rpc<string>(db, 'assessment_start($1)', [assessment]);
    await rpc(db, 'assessment_submit($1,$2)', [attempt, '[0]']);
    d = await dashboard(f);
    assert.deepEqual(d.enrollments[0].assessments, { done: 1, total: 1 }, 'a failed finished attempt still counts as done');
    assert.equal(d.enrollments[0].continue, null);
    assert.equal(d.deadlines.length, 0);
    assert.ok(d.enrollments[0].next_session, 'nothing left to do: the next session is what follows');

    // The definition of «done» is written once: the dashboard equals learner_progress for the same learner.
    const [p] = await sql<any>(f, 'select * from private.learner_progress(array[$1::uuid],null,null,now())', [userId(4)]);
    assert.equal(p.tasks_done, d.enrollments[0].assignments.done + d.enrollments[0].assessments.done);
    assert.equal(p.tasks_expected, d.enrollments[0].assignments.total + d.enrollments[0].assessments.total);

    // Another learner sees none of it.
    await asUser(db, 5);
    const other = await dashboard(f);
    assert.equal(other.enrollments[0].assignments.done, 0);
    assert.deepEqual(other.enrollments[0].assessments, { done: 0, total: 1 });
    assert.equal(other.deadlines.length, 2);
  } finally { await f.db.close(); }
});

test('the meeting link reaches the dashboard only inside the join window of the existing function', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); await f.enroll();
    await sql(f, `insert into private.session_meeting_links(session_id,url,updated_by) values($1,'https://meet.google.com/abc-defg-hij',$2)`, [f.session.id, userId(3)]);
    await asUser(db, 4);
    await moveSession(f, 120); await asUser(db, 4);
    let n = (await dashboard(f)).next_session;
    assert.equal(n.has_link, true); assert.equal(n.url, null, 'two hours before: hidden');
    await moveSession(f, 40); await asUser(db, 4);
    assert.equal((await dashboard(f)).next_session.url, null, '40 minutes before: still hidden');
    await moveSession(f, 20); await asUser(db, 4);
    n = (await dashboard(f)).next_session;
    assert.equal(n.url, 'https://meet.google.com/abc-defg-hij', 'inside the 30 minutes before the start');
    await moveSession(f, -10, 60); await asUser(db, 4);
    assert.equal((await dashboard(f)).next_session.url, 'https://meet.google.com/abc-defg-hij', 'the session is running: still the next one, link open');
    await moveSession(f, -120, 60); await asUser(db, 4);
    assert.equal((await dashboard(f)).next_session, null, 'a finished session is no longer next');
  } finally { await f.db.close(); }
});

test('the dashboard and the calendar feed refuse the anonymous visitor and show a learner only their own enrolments', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); await f.enroll();
    await asAnon(db);
    await assert.rejects(dashboard(f)); await assert.rejects(rpc(db, 'learner_calendar($1,null)', [f.offering.id]));
    await asUser(db, 5);
    const empty = await dashboard(f);
    assert.deepEqual([empty.enrollments, empty.deadlines, empty.next_session, empty.other], [[], [], null, []]);
    await assert.rejects(rpc(db, 'learner_calendar($1,null)', [f.offering.id]), { code: '42501' });
    // A trainer is not a learner of the offering either.
    await asUser(db, 3, ADMIN);
    await assert.rejects(rpc(db, 'learner_calendar($1,null)', [f.offering.id]), { code: '42501' });

    await asUser(db, 4);
    await sql(f, `insert into private.session_meeting_links(session_id,url,updated_by) values($1,'https://meet.google.com/secret-room',$2)`, [f.session.id, userId(3)]);
    await asUser(db, 4);
    const cal = await rpc(db, 'learner_calendar($1,null)', [f.offering.id]);
    assert.equal(cal.sessions.length, 1); assert.equal(cal.sessions[0].id, f.session.id);
    assert.equal(JSON.stringify(cal).includes('meet.google.com'), false, 'the calendar never carries the meeting link');
    assert.equal((await rpc(db, 'learner_calendar($1,$2)', [f.offering.id, f.session.id])).sessions.length, 1);
    assert.equal((await rpc(db, 'learner_calendar($1,$2)', [f.offering.id, randomUUID()])).sessions.length, 0);
    // A cancelled enrolment loses the feed and the card.
    await root(f); await db.exec(`update public.enrollments set status='cancelled' where learner_id='${userId(4)}'`);
    await asUser(db, 4);
    await assert.rejects(rpc(db, 'learner_calendar($1,null)', [f.offering.id]), { code: '42501' });
    const after = await dashboard(f);
    assert.equal(after.enrollments.length, 0); assert.equal(after.other.length, 1); assert.equal(after.other[0].status, 'cancelled');
  } finally { await f.db.close(); }
});

test('«what is left for your certificate» comes from certificate_eligibility and eligibility_reasons without re-writing the rules', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); await f.enroll();
    await publishAssessment(f, '2098-06-01');
    await asUser(db, 4);
    // Running offering: attendance is pending, never «unmet».
    let c = (await dashboard(f)).enrollments[0].certificate;
    assert.equal(c.offering_ended, false); assert.equal(c.eligible, false);
    assert.equal(c.attendance.status, 'pending'); assert.ok(c.reasons.includes('offering_not_ended'));
    // Ended offering with no attendance and an unpassed quiz.
    await root(f); await db.exec('set session_replication_role = replica');
    await db.query(`update public.offerings set starts_at=date_trunc('second',now())-interval '20 days',ends_at=date_trunc('second',now())-interval '10 days',registration_opens_at=now()-interval '60 days',registration_closes_at=now()-interval '30 days' where id=$1`, [f.offering.id]);
    await db.query(`update private.training_sessions set starts_at=date_trunc('second',now())-interval '20 days',ends_at=date_trunc('second',now())-interval '20 days'+interval '2 hours' where id=$1`, [f.session.id]);
    await db.exec('set session_replication_role = origin');
    await asUser(db, 4);
    const card = (await dashboard(f)).enrollments[0]; c = card.certificate;
    assert.equal(card.ended, true); assert.equal(c.offering_ended, true);
    const expected = (await sql<{ r: string[]; e: any }>(f, `select private.eligibility_reasons(v) as r,v as e from (select private.certificate_eligibility(id) as v from public.enrollments where learner_id=$1) q`, [userId(4)]))[0];
    assert.deepEqual(c.reasons, expected.r, 'the reasons are exactly those of the existing function');
    assert.equal(c.eligible, expected.e.eligible);
    assert.equal(c.attendance.status, expected.e.meets_attendance ? 'met' : 'unmet');
    assert.equal(c.assessments.met, expected.e.meets_assessments);
    assert.equal(c.certificate_id, null);
    // An issued certificate is offered by its id; a revoked one is not.
    const enrollment = (await sql<{ id: string }>(f, 'select id from public.enrollments where learner_id=$1', [userId(4)]))[0].id;
    await root(f); await db.exec('set session_replication_role = replica');
    await db.query(`insert into private.certificates(enrollment_id,verification_code,snapshot,status,issue_reason,issued_by) values($1,$2,'{}','issued','Issued for the test',$3)`, [enrollment, 'A'.repeat(32), userId(2)]);
    await db.exec('set session_replication_role = origin');
    await asUser(db, 4);
    const id = (await sql<{ id: string }>(f, `select id from private.certificates where enrollment_id=$1`, [enrollment]))[0].id;
    await asUser(db, 4);
    assert.equal((await dashboard(f)).enrollments[0].certificate.certificate_id, id);
  } finally { await f.db.close(); }
});
