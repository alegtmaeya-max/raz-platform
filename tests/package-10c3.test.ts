import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asAnon, asUser, createUser, makeTrainer, userId } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const root = async (f: Fixture) => { await f.db.exec('reset role'); };
const sql = async <T = any>(f: Fixture, text: string, params: unknown[] = []) => { await root(f); return (await f.db.query<T>(text, params)).rows; };
const ADMIN = { aal: 'aal2' as const };

/** Moves the fixture offering (and its session) into the past: it ran 20 to 10 days ago, the session on day -20. */
async function pastOffering(f: Fixture) {
  await root(f);
  await f.db.exec('set session_replication_role = replica');
  await f.db.query(`update public.offerings set starts_at=date_trunc('second',now())-interval '20 days',ends_at=date_trunc('second',now())-interval '10 days',registration_opens_at=now()-interval '60 days',registration_closes_at=now()-interval '21 days',capacity=10 where id=$1`, [f.offering.id]);
  await f.db.query(`update private.training_sessions set starts_at=date_trunc('second',now())-interval '20 days',ends_at=date_trunc('second',now())-interval '20 days'+interval '2 hours' where offering_id=$1`, [f.offering.id]);
  await f.db.exec('set session_replication_role = origin');
}
async function addSession(f: Fixture, title: string, days: number) {
  return (await sql<{ id: string }>(f, `insert into private.training_sessions(offering_id,title,starts_at,ends_at) values($1,$2,date_trunc('second',now())+($3::numeric*interval '1 day'),date_trunc('second',now())+($3::numeric*interval '1 day')+interval '1 hour') returning id`, [f.offering.id, title, days]))[0].id;
}
async function deliver(f: Fixture, session: string, trainer: number, ended: boolean) {
  await sql(f, `insert into private.session_deliveries(session_id,trainer_user_id,started_at,ended_at) select x.id,$2,x.starts_at,case when $3 then x.ends_at end from private.training_sessions x where x.id=$1`, [session, userId(trainer), ended]);
}
async function attend(f: Fixture, enrollment: string, session: string, seconds: number) {
  await sql(f, `insert into private.learning_attendance(enrollment_id,session_id,intervals,attended_seconds,scheduled_seconds,session_version)
    select $1,x.id,'[]',$3,floor(extract(epoch from x.ends_at))-ceil(extract(epoch from x.starts_at)),x.version from private.training_sessions x where x.id=$2`, [enrollment, session, seconds]);
}
const enrollmentOf = async (f: Fixture, learner: number) => (await sql<{ id: string }>(f, 'select id from public.enrollments where learner_id=$1 and offering_id=$2', [userId(learner), f.offering.id]))[0].id;
const day = async (f: Fixture, offset: number) => (await sql<{ d: string }>(f, `select ((now() at time zone 'Asia/Riyadh')::date+$1::integer)::text as d`, [offset]))[0].d;
async function publishAssignment(f: Fixture) {
  await asUser(f.db, 3, ADMIN);
  const id = randomUUID();
  await rpc(f.db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, f.offering.id, 'Task', 'Explain the approach.', '2020-01-01', '2098-01-01', 2, 15, 10]);
  return id;
}
async function submit(f: Fixture, learner: number, assignment: string) {
  await asUser(f.db, learner); await rpc(f.db, 'assignment_write($1,$2,$3,0,true)', [assignment, randomUUID(), 'Answer']);
}

test('the trainers report counts delivered, undelivered and not-ended sessions per trainer inside the period, and attendance stops at the end of it', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f);
    await db.exec(`update public.offerings set capacity=10 where id='${f.offering.id}'`);
    await asUser(db, 4); await f.enroll(); await asUser(db, 5); await f.enroll();
    const assignment = await publishAssignment(f); await submit(f, 4, assignment);
    // A second trainer on the same offering, an idle active trainer and an idle inactive one.
    const second = await makeTrainer(db, 7, { display_name: 'Second trainer' });
    await makeTrainer(db, 8, { display_name: 'Idle trainer' });
    await makeTrainer(db, 9, { display_name: 'Inactive trainer', active: false });
    await asUser(db, 2, ADMIN);
    const version = (await sql<{ version: number }>(f, 'select version from public.offerings where id=$1', [f.offering.id]))[0].version;
    await asUser(db, 2, ADMIN);
    await rpc(db, 'training_assign_trainer($1,$2,true,$3)', [f.offering.id, second.id, version]);

    await pastOffering(f);
    const s1 = f.session.id, s2 = await addSession(f, 'Open', -19), s3 = await addSession(f, 'Missed', -18), s4 = await addSession(f, 'After the narrow period', -12);
    await addSession(f, 'Future', 3);
    await deliver(f, s1, 3, true); await deliver(f, s2, 3, false);
    // Back-date the extra sessions' ends (addSession puts the end one hour after the start).
    const [e4, e5] = [await enrollmentOf(f, 4), await enrollmentOf(f, 5)];
    await attend(f, e4, s1, 3600); await attend(f, e5, s1, 7200);
    const form = randomUUID();
    await sql(f, `insert into private.learning_feedback_forms(id,offering_id,title,question,available_from,available_until,created_by) values($1,$2,'Rating','How was the course?',now()-interval '30 days',now()+interval '30 days',$3)`, [form, f.offering.id, userId(2)]);
    await sql(f, `insert into private.learning_feedback_responses(form_id,enrollment_id,rating) values($1,$2,5),($1,$3,3)`, [form, e4, e5]);

    const [from, toWide, toNarrow] = [await day(f, -30), await day(f, 0), await day(f, -15)];
    await asUser(db, 2, ADMIN);
    const wide = await rpc(db, 'trainers_report($1,$2,null,false)', [from, toWide]);
    const narrow = await rpc(db, 'trainers_report($1,$2,null,false)', [from, toNarrow]);
    const pick = (report: any, n: number) => report.trainers.find((t: any) => t.user_id === userId(n));
    // Idle and inactive trainers are left out by default; the filter's options still list everybody with an account.
    assert.deepEqual(wide.trainers.map((t: any) => t.user_id).sort(), [userId(3), userId(7)].sort());
    assert.equal(wide.options.length, 4);

    const t3 = pick(wide, 3), t7 = pick(wide, 7);
    assert.deepEqual([t3.offerings, t3.running, t3.delivered, t3.not_ended, t3.undelivered], [1, 0, 1, 1, 2], 'delivered by 3: one ended, one not ended; two sessions nobody delivered');
    assert.deepEqual([t7.offerings, t7.delivered, t7.not_ended, t7.undelivered], [1, 0, 0, 2], 'a missed session counts against each assigned trainer; delivered ones only for who delivered');
    assert.deepEqual([pick(narrow, 3).undelivered, pick(narrow, 7).undelivered], [1, 1], 'the session after the end of the period is not counted');

    // Attendance is the existing function's answer, as of the end of the period (or now if earlier).
    const expectAttendance = async (to: string) => (await sql<{ v: string | null }>(f, `select round(100.0*sum(got)/nullif(sum(seconds),0),1)::text as v from private.attendance_rows(array[$1::uuid],
      least((($2::date+1)::timestamp at time zone 'Asia/Riyadh'),now())) where status<>'cancelled'`, [f.offering.id, to]))[0].v;
    assert.equal(Number(t3.attendance_percent), Number(await expectAttendance(toWide)));
    assert.equal(Number(pick(narrow, 3).attendance_percent), Number(await expectAttendance(toNarrow)));
    assert.ok(Number(t3.attendance_percent) < Number(pick(narrow, 3).attendance_percent), 'the later missed session lowers the wide figure only');
    assert.ok(Number(t3.attendance_percent) > 0, 'the attendance fixture is not empty');

    // Rating: responses before the end of the period; none yet for the narrow one.
    assert.deepEqual([Number(t3.rating_average), t3.rating_count], [4, 2]);
    assert.deepEqual([pick(narrow, 3).rating_average, pick(narrow, 3).rating_count], [null, 0]);

    // Waiting for grading equals staff_attention for the trainer on their own offerings.
    assert.equal(t3.pending, 1);
    await asUser(db, 3, ADMIN);
    assert.equal((await rpc(db, 'staff_attention()')).grading_total, t3.pending);

    // The offering rows agree with the totals.
    assert.equal(t3.offering_rows.length, 1);
    assert.deepEqual([t3.offering_rows[0].sessions_delivered, t3.offering_rows[0].sessions_undelivered, t3.offering_rows[0].sessions_not_ended], [1, 2, 1]);

    // "Show trainers without offerings" adds only active trainers.
    await asUser(db, 2, ADMIN);
    const idle = await rpc(db, 'trainers_report($1,$2,null,true)', [from, toWide]);
    assert.deepEqual(idle.trainers.map((t: any) => t.user_id).sort(), [userId(3), userId(7), userId(8)].sort());
    assert.equal(pick(idle, 8).offerings, 0);
    // A trainer filter narrows to that trainer.
    assert.deepEqual((await rpc(db, 'trainers_report($1,$2,$3,false)', [from, toWide, userId(7)])).trainers.map((t: any) => t.user_id), [userId(7)]);
    // A period that misses the offering lists nobody (unless idle trainers are asked for).
    assert.equal((await rpc(db, 'trainers_report($1,$2,null,false)', [await day(f, -200), await day(f, -100)])).trainers.length, 0);
    void s4; void s3;
  } finally { await db.close(); }
});

test('the trainers report is for training.manage only, validates its period, and its CSV is audited and rate limited', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f); await createUser(db, 6, { mfa: true }); await createUser(db, 10, { mfa: true });
    await asUser(db, 1, ADMIN);
    const registrar = await rpc(db, 'role_save($1,$2,$3,$4,true,null)', [null, 'مسجّل فقط', '', ['registrations.manage']]);
    const trainingOnly = await rpc(db, 'role_save($1,$2,$3,$4,true,null)', [null, 'تدريب فقط', '', ['training.manage']]);
    await rpc(db, 'admin_set_role($1,$2,true,$3)', [userId(6), registrar.name, 'Registrar fixture']);
    await rpc(db, 'admin_set_role($1,$2,true,$3)', [userId(10), trainingOnly.name, 'Training only fixture']);
    const [from, to] = [await day(f, -30), await day(f, 0)];

    await asUser(db, 10, ADMIN); assert.ok(await rpc(db, 'trainers_report($1,$2,null,false)', [from, to]), 'training.manage alone is enough');
    for (const who of [3, 6]) { await asUser(db, who, ADMIN); await assert.rejects(rpc(db, 'trainers_report($1,$2,null,false)', [from, to]), { code: '42501' }, `user ${who}`); await assert.rejects(rpc(db, 'trainers_report_export($1,$2,null,false)', [from, to]), { code: '42501' }); }
    await asUser(db, 4); await assert.rejects(rpc(db, 'trainers_report($1,$2,null,false)', [from, to]), { code: '42501' });
    await asAnon(db); await assert.rejects(rpc(db, 'trainers_report($1,$2,null,false)', [from, to]));

    await asUser(db, 2, ADMIN);
    for (const [a, b] of [[to, from], [await day(f, -400), to], [null, to], [from, null]] as const) await assert.rejects(rpc(db, 'trainers_report($1,$2,null,false)', [a, b]), { code: '22023' });
    await assert.rejects(rpc(db, 'trainers_report($1,$2,$3,false)', [from, to, randomUUID()]), { code: '22023' });
    assert.ok(await rpc(db, 'trainers_report($1,$2,null,false)', [await day(f, -366), to]), '366 days is allowed');

    for (let i = 0; i < 5; i++) assert.equal((await rpc(db, 'trainers_report_export($1,$2,null,false)', [from, to])).truncated, false);
    await assert.rejects(rpc(db, 'trainers_report_export($1,$2,null,false)', [from, to]), { code: 'PT429' });
    const audits = await sql<{ details: any }>(f, `select details from private.audit_events where action='reports.trainers.export'`);
    assert.equal(audits.length, 5); assert.equal(audits[0].details.from, from);
  } finally { await db.close(); }
});

test('the learners report adds attendance, tasks, certificates and eligibility without changing who is listed, and agrees with the offering report', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f);
    await db.exec(`update public.offerings set capacity=10 where id='${f.offering.id}'`);
    await asUser(db, 4); await f.enroll(); await asUser(db, 5); await f.enroll();
    const assignment = await publishAssignment(f); await submit(f, 4, assignment);
    // A third account whose only enrolment was cancelled.
    await root(f); await createUser(db, 6);
    await db.exec('set session_replication_role = replica');
    await db.query(`insert into public.enrollments(learner_id,offering_id,status,accepted_terms_version_id) select $1,o.id,'cancelled',o.terms_version_id from public.offerings o where o.id=$2`, [userId(6), f.offering.id]);
    await db.exec('set session_replication_role = origin');
    await pastOffering(f);
    const [e4, e5] = [await enrollmentOf(f, 4), await enrollmentOf(f, 5)];
    await attend(f, e4, f.session.id, 3600); await attend(f, e5, f.session.id, 7200);
    await sql(f, `insert into private.certificates(enrollment_id,verification_code,snapshot,status,issue_reason,issued_by) values($1,$2,'{}','issued','Test certificate',$3)`, [e5, 'B'.repeat(32), userId(1)]);

    await asUser(db, 2, ADMIN);
    const report = await rpc(db, 'learners_report($1,null,null,$2,null,null,25)', ['', '']);
    const row = (n: number) => report.learners.find((l: any) => l.user_id === userId(n));
    const listed = await rpc(db, 'learners_list($1,null,null,$2,null,null,25)', ['', '']);
    assert.deepEqual(report.learners.map((l: any) => l.user_id), listed.learners.map((l: any) => l.user_id), 'the same learners in the same order');
    assert.equal(report.total, listed.total);

    const direct = async (enrollment: string) => (await sql<{ v: any }>(f, 'select private.certificate_eligibility($1) as v', [enrollment]))[0].v;
    const [d4, d5] = [await direct(e4), await direct(e5)];
    assert.equal(d5.eligible, true, 'full attendance, no required assignment'); assert.equal(d4.eligible, false);
    assert.deepEqual([row(4).enrollments, row(4).tasks_done, row(4).tasks_expected, row(4).certificates, row(4).ended, row(4).eligible, row(4).in_progress], [1, 1, 1, 0, 1, 0, 0]);
    assert.deepEqual([row(5).enrollments, row(5).tasks_done, row(5).tasks_expected, row(5).certificates, row(5).ended, row(5).eligible, row(5).in_progress], [1, 0, 1, 1, 1, 1, 0]);
    assert.equal(row(6).enrollments, 0, 'a cancelled enrolment is not counted'); assert.equal(row(6).attendance_percent, null);

    // The same numbers as the offering report (10c-2): one definition of «done», of attendance and of eligibility.
    const roster = (await rpc(db, 'offering_report($1)', [f.offering.id])).roster;
    for (const n of [4, 5]) {
      const line = roster.find((r: any) => r.learner_id === userId(n));
      assert.equal(row(n).tasks_done, line.assignments_done + line.assessments_done);
      assert.equal(Number(row(n).attendance_percent), Number(line.attendance_percent));
      assert.equal(row(n).eligible, line.eligible ? 1 : 0);
    }

    // Filters: an offering that nobody joined gives empty columns, not a different list rule; «archived» lists nobody here.
    const none = await rpc(db, 'learners_report($1,null,$2,$3,null,null,25)', ['', randomUUID(), '']);
    assert.equal(none.total, 0);
    assert.equal((await rpc(db, 'learners_report($1,null,null,$2,null,null,25)', ['', 'archived'])).total, 0);
    const one = await rpc(db, 'learners_report($1,null,$2,$3,null,null,1)', ['', f.offering.id, '']);
    assert.equal(one.learners.length, 1); assert.equal(one.has_more, true); assert.ok(one.next);
    await assert.rejects(rpc(db, 'learners_report($1,null,null,$2,null,null,0)', ['', '']), { code: '22023' });
    await assert.rejects(rpc(db, 'learners_report($1,null,null,$2,null,null,25)', ['', 'nonsense']), { code: '22023' });

    // Export: the same rows, audited, rate limited.
    for (let i = 0; i < 5; i++) { const exported = await rpc(db, 'learners_report_export($1,null,null,$2)', ['', '']); assert.equal(exported.rows.length, report.learners.length); assert.equal(exported.truncated, false); }
    await assert.rejects(rpc(db, 'learners_report_export($1,null,null,$2)', ['', '']), { code: 'PT429' });
    assert.equal((await sql(f, `select 1 from private.audit_events where action='reports.learners.export'`)).length, 5);
  } finally { await db.close(); }
});

test('the learners report is for registrations.manage only, and the helpers are not callable from outside', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f); await createUser(db, 6, { mfa: true });
    await asUser(db, 1, ADMIN);
    const trainingOnly = await rpc(db, 'role_save($1,$2,$3,$4,true,null)', [null, 'تدريب فقط', '', ['training.manage']]);
    await rpc(db, 'admin_set_role($1,$2,true,$3)', [userId(6), trainingOnly.name, 'Training only fixture']);
    for (const who of [3, 6]) { await asUser(db, who, ADMIN); await assert.rejects(rpc(db, 'learners_report($1,null,null,$2,null,null,25)', ['', '']), { code: '42501' }, `user ${who}`); await assert.rejects(rpc(db, 'learners_report_export($1,null,null,$2)', ['', '']), { code: '42501' }); }
    await asUser(db, 4); await assert.rejects(rpc(db, 'learners_report($1,null,null,$2,null,null,25)', ['', '']), { code: '42501' });
    await asAnon(db); await assert.rejects(rpc(db, 'learners_report($1,null,null,$2,null,null,25)', ['', '']));
    await asUser(db, 2, ADMIN);
    for (const call of ['private.learner_progress(array[]::uuid[],null,null,now())', 'private.trainers_report_rows(now(),now(),null,false,now(),1)', 'private.learners_report_export_cap()']) await assert.rejects(db.query(`select ${call}`));
  } finally { await db.close(); }
});
