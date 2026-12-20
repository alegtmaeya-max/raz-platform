import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asUser, asAnon, createUser, userId } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

const migration = readFileSync(new URL('../supabase/migrations/20261218100000_package_11d.sql', import.meta.url), 'utf8');
const md5 = (text: string) => createHash('md5').update(text).digest('hex');
const DAY = 86_400_000;

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const root = async (f: Fixture) => { await f.db.exec('reset role'); };
const metrics = async (f: Fixture, user: number) => { await asUser(f.db, user, user <= 3 ? { aal: 'aal2' } : {}); return rpc(f.db, 'workspace_metrics()'); };
/** Inserts enrollments straight into the table (as the table owner) with the given age in days and status. */
async function seedEnrollments(f: Fixture, offering: string, rows: { n: number; days: number; status?: string }[], firstUser = 6) {
  await root(f);
  let n = firstUser;
  for (const row of rows) for (let i = 0; i < row.n; i++, n++) {
    await createUser(f.db, n);
    await f.db.exec('set session_replication_role = replica');
    await f.db.query('insert into public.enrollments(learner_id,offering_id,status,created_at,accepted_terms_version_id) select $1,o.id,$3,clock_timestamp()-($4::numeric*interval \'1 day\'),o.terms_version_id from public.offerings o where o.id=$2', [userId(n), offering, row.status ?? 'active', row.days]);
    await f.db.exec('set session_replication_role = origin');
  }
  return n;
}

test('private.staff_attention differs from the live dev body only by the added totals (md5 proof)', () => {
  const start = migration.indexOf('CREATE OR REPLACE FUNCTION private.staff_attention()');
  const open = migration.indexOf('$function$', start) + '$function$'.length;
  const body = migration.slice(open, migration.indexOf('$function$', open));
  const undo = body
    .replace('min(s.submitted_at) as oldest,\n      sum(count(*)) over ()::integer as total_pending,count(*) over ()::integer as total_offerings\n', 'min(s.submitted_at) as oldest\n')
    .replace('count(*) filter(where f.ready)::integer as ready,\n        sum(count(*) filter(where f.ready)) over ()::integer as total_ready\n', 'count(*) filter(where f.ready)::integer as ready\n')
    .replace("e.status in ('active','completed')) as learners,\n      count(*) over ()::integer as total\n", "e.status in ('active','completed')) as learners\n")
    .replace("ot.revoked_at is null),'') as trainers,\n        count(*) over ()::integer as total\n", "ot.revoked_at is null),'') as trainers\n")
    .replace(/'undelivered',undelivered,\n    'grading_total'[\s\S]*?'undelivered_total',coalesce\(\(undelivered->0->>'total'\)::integer,0\)\);/, "'undelivered',undelivered);");
  // md5 of prosrc read from the live dev project on 2026-12-18, before this package.
  assert.equal(md5(undo), '98141491172bd1a607ba10b72f92a3fa');
});

test('staff_attention keeps its truncated lists and now reports exact totals', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f);
    await db.exec(`update public.offerings set capacity=5 where id='${f.offering.id}'`);
    await asUser(db, 4); await f.enroll();
    await asUser(db, 5); await f.enroll();
    // Ten sessions starting within the next week (list cap 8) and nine finished, never-started sessions (list cap 8).
    await root(f);
    await db.exec('set session_replication_role = replica');
    for (let i = 1; i <= 10; i++) await db.query(`insert into private.training_sessions(offering_id,title,starts_at,ends_at) values($1,$2,clock_timestamp()+($3::numeric*interval '1 hour'),clock_timestamp()+($3::numeric*interval '1 hour')+interval '30 minutes')`, [f.offering.id, `Soon ${i}`, i]);
    for (let i = 1; i <= 9; i++) await db.query(`insert into private.training_sessions(offering_id,title,starts_at,ends_at) values($1,$2,clock_timestamp()-($3::numeric*interval '1 day'),clock_timestamp()-($3::numeric*interval '1 day')+interval '30 minutes')`, [f.offering.id, `Past ${i}`, i + 1]);
    await db.exec('set session_replication_role = origin');
    // Four submissions waiting for review: two assignments x two learners.
    await asUser(db, 3, { aal: 'aal2' });
    const assignments = [randomUUID(), randomUUID()];
    for (const id of assignments) await rpc(db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, f.offering.id, `Task ${id.slice(0, 4)}`, 'Explain the approach.', '2020-01-01', '2098-01-01', 2, 15, 10]);
    for (const learner of [4, 5]) { await asUser(db, learner); for (const id of assignments) await rpc(db, 'assignment_write($1,$2,$3,0,true)', [id, randomUUID(), 'Answer']); }
    await asUser(db, 1, { aal: 'aal2' });
    const attention = await rpc(db, 'staff_attention()');
    assert.equal(attention.sessions.length, 8); assert.equal(attention.sessions_total, 10);
    assert.equal(attention.undelivered.length, 8); assert.equal(attention.undelivered_total, 9);
    assert.equal(attention.grading_total, 4); assert.equal(attention.grading_offerings, 1);
    assert.equal(attention.grading[0].pending, 4);
    assert.equal(attention.certificates_total, 0);

    // The trainer block and the trainer's own attention agree on what is waiting.
    const trainer = await metrics(f, 3);
    assert.equal(trainer.attention.grading_total, 4);
    assert.equal(trainer.trainer.grading.count, 4, 'the helper and staff_attention apply the same grading rule');
  } finally { await db.close(); }
});

test('the registration cards, the twelve weekly windows and the seat numbers add up', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f);
    await db.exec(`update public.offerings set capacity=20 where id='${f.offering.id}'`);
    // 3 enrollments in the last 7 days, 2 in days 8-14, 1 around week 6, 4 around week 12, 1 older than 84 days; one of the recent ones is cancelled.
    await seedEnrollments(f, f.offering.id, [{ n: 2, days: 2 }, { n: 1, days: 3, status: 'cancelled' }, { n: 2, days: 10 }, { n: 1, days: 36 }, { n: 4, days: 80 }, { n: 1, days: 90 }]);
    const m = await metrics(f, 1);
    const r = m.registrations;
    assert.equal(r.weekly.length, 12);
    assert.deepEqual(r.weekly.map((w: { count: number }) => w.count), [4, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 3]);
    assert.equal(r.registrations.this_week, 3); assert.equal(r.registrations.previous_week, 2);
    assert.equal(r.weekly[11].count, r.registrations.this_week, 'the last column equals the card');
    assert.equal(r.weekly.reduce((sum: number, w: { count: number }) => sum + w.count, 0), 10, 'the columns add up to the enrollments of the last 84 days');
    const ends = r.weekly.map((w: { ends_at: string }) => new Date(w.ends_at).getTime());
    for (let i = 1; i < 12; i++) assert.ok(Math.abs(ends[i] - ends[i - 1] - 7 * DAY) < 1000, 'consecutive 7-day windows');
    // Seats: 9 non-cancelled enrollments are counted (the 90-day-old one too) out of 20.
    assert.deepEqual([r.seats.occupied, r.seats.capacity, r.seats.percent], [10, 20, 50]);
    assert.equal(r.seats.open, 1);
    assert.equal(r.active_learners.value, 10); assert.equal(r.active_learners.new_this_week, 2);

    // The same numbers the enrollment dashboard shows (one rule, two readers).
    const dash = await rpc(db, 'enrollment_dashboard()');
    assert.equal(dash.cards.open_now, r.seats.open); assert.equal(dash.cards.closing_72h, r.seats.closing_72h);
    assert.equal(dash.cards.seats_percent, r.seats.percent);
    assert.equal(dash.cards.weekly.this_week, r.registrations.this_week); assert.equal(dash.cards.weekly.previous_week, r.registrations.previous_week);
  } finally { await db.close(); }
});

test('the completion rate counts learners who meet the certificate requirements or hold a certificate, with a safety cap and a change in points', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f);
    // Move the fixture offering to "ended 10 days ago" and clone it as "ended 40 days ago" (the previous 30-day window).
    await db.exec('set session_replication_role = replica');
    await db.query(`update public.offerings set starts_at=clock_timestamp()-interval '12 days',ends_at=clock_timestamp()-interval '10 days',registration_closes_at=clock_timestamp()-interval '13 days',capacity=50 where id=$1`, [f.offering.id]);
    const old = randomUUID();
    await db.query(`create temp table clone as select * from public.offerings where id=$1`, [f.offering.id]);
    await db.query(`update clone set id=$1,starts_at=clock_timestamp()-interval '42 days',ends_at=clock_timestamp()-interval '40 days',registration_closes_at=clock_timestamp()-interval '43 days'`, [old]);
    await db.exec('insert into public.offerings select * from clone');
    await db.exec('set session_replication_role = origin');
    await seedEnrollments(f, f.offering.id, [{ n: 4, days: 20 }]);
    await seedEnrollments(f, old, [{ n: 2, days: 50 }], 20);
    // One learner of the current window already holds an issued certificate.
    await root(f);
    await db.exec('set session_replication_role = replica');
    const enrolled = (await db.query<{ id: string }>('select id from public.enrollments where offering_id=$1 order by id', [f.offering.id])).rows;
    await db.query(`insert into private.certificates(enrollment_id,verification_code,snapshot,status,issue_reason,issued_by) values($1,$2,'{}','issued','Test certificate',$3)`, [enrolled[0].id, 'A'.repeat(32), userId(1)]);
    await db.exec('set session_replication_role = origin');

    const expected = async (offering: string) => {
      const rows = (await db.query<{ ok: boolean; held: boolean }>(`select coalesce((private.certificate_eligibility(e.id)->>'eligible')::boolean,false) as ok,
        exists(select 1 from private.certificates k where k.enrollment_id=e.id and k.status='issued') as held from public.enrollments e where e.offering_id=$1 and e.status in ('active','completed')`, [offering])).rows;
      return { total: rows.length, qualified: rows.filter((x) => x.ok || x.held).length, issued: rows.filter((x) => x.held).length };
    };
    const now = await expected(f.offering.id); const before = await expected(old);
    assert.equal(now.total, 4); assert.ok(now.qualified >= 1, 'the certificate holder counts even if eligibility says otherwise');
    const m = await metrics(f, 1);
    const c = m.registrations.completion;
    assert.deepEqual([c.total, c.evaluated, c.qualified, c.issued, c.truncated], [now.total, now.total, now.qualified, 1, false]);
    assert.equal(c.percent, Math.round((1000 * now.qualified) / now.total) / 10);
    assert.equal(c.previous_percent, before.total ? Math.round((1000 * before.qualified) / before.total) / 10 : null);
    assert.equal(c.delta, Math.round((c.percent - c.previous_percent) * 10) / 10);

    // The cap: only the first rows are evaluated and the result says so.
    await root(f);
    const capped = (await db.query<{ v: Record<string, unknown> }>(`select private.completion_window(clock_timestamp()-interval '30 days',clock_timestamp(),2) as v`)).rows[0].v;
    assert.deepEqual([capped.total, capped.evaluated, capped.truncated], [4, 2, true]);
    // No enrollments in a window: no percentage rather than a division by zero.
    const empty = (await db.query<{ v: Record<string, unknown> }>(`select private.completion_window(clock_timestamp()-interval '300 days',clock_timestamp()-interval '200 days',2000) as v`)).rows[0].v;
    assert.deepEqual([empty.total, empty.percent], [0, null]);
  } finally { await db.close(); }
});

test('certificate counts compare the last 30 days with the 30 before', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f);
    await db.exec(`update public.offerings set capacity=10 where id='${f.offering.id}'`);
    await seedEnrollments(f, f.offering.id, [{ n: 4, days: 5 }]);
    await root(f);
    await db.exec('set session_replication_role = replica');
    const rows = (await db.query<{ id: string }>('select id from public.enrollments order by id')).rows;
    // Days since issue: two inside the last 30 days, one in the 30 before, one older than 60 (one issued certificate per enrollment).
    for (const [i, days] of [3, 5, 40, 100].entries()) {
      await db.query(`insert into private.certificates(enrollment_id,verification_code,snapshot,status,issue_reason,issued_by,issued_at) values($1,$2,'{}','issued','Test certificate',$3,clock_timestamp()-($4::numeric*interval '1 day'))`, [rows[i].id, String(i + 1).repeat(32), userId(1), days]);
    }
    await db.exec('set session_replication_role = origin');
    const m = await metrics(f, 1);
    assert.deepEqual(m.certificates_issued, { this_period: 2, previous_period: 1 });
  } finally { await db.close(); }
});

test('every block is checked against its own permission, and visitors and learners are refused', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); await f.enroll();
    // Training administrator and system administrator see the administration blocks.
    const admin = await metrics(f, 1);
    for (const key of ['registrations', 'certificates_issued', 'sessions_today', 'attention', 'alerts', 'training']) assert.notEqual(admin[key], null, key);
    // The assigned trainer sees only the trainer's own blocks.
    const trainer = await metrics(f, 3);
    assert.equal(trainer.registrations, null); assert.equal(trainer.alerts, null); assert.equal(trainer.training, null); assert.equal(trainer.certificates_issued, null);
    assert.notEqual(trainer.trainer, null); assert.notEqual(trainer.attention, null);
    assert.equal(trainer.trainer.assigned, 1);
    // A learner, another signed-in user without staff permissions, and a signed-out visitor are refused.
    await asUser(db, 4);
    await assert.rejects(rpc(db, 'workspace_metrics()'), { code: '42501' });
    await asUser(db, 5);
    await assert.rejects(rpc(db, 'workspace_metrics()'), { code: '42501' });
    await asAnon(db);
    await assert.rejects(rpc(db, 'workspace_metrics()'));
    // The helpers are not callable from outside.
    await asUser(db, 1, { aal: 'aal2' });
    for (const call of ['private.pending_grading($1)', 'private.completion_window(now(),now(),1)']) await assert.rejects(db.query(`select ${call}`, call.includes('$1') ? [[f.offering.id]] : []));
  } finally { await db.close(); }
});
