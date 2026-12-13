import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asAnon, asUser, createUser, userId } from './helpers/database';
import { registrationState, occupancyPercent, offeringPhase } from '../src/lib/enrollments/rules';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const HOUR = 3600_000, DAY = 24 * HOUR;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

type Spec = { opens?: number; closes?: number; starts?: number; ends?: number; capacity?: number; status?: string; occupied?: number; cancelled?: number;
  trainer?: boolean; sessions?: number; course?: string };
/** An offering inserted directly (as the owner) with times relative to now, so each case sits exactly where it needs to. */
async function addOffering(f: Fixture, spec: Spec = {}): Promise<string> {
  await f.db.exec('reset role');
  const starts = spec.starts ?? 30 * DAY, ends = spec.ends ?? starts + 4 * HOUR;
  const row = (await f.db.query<{ id: string }>(
    `insert into public.offerings(course_id,starts_at,ends_at,registration_opens_at,registration_closes_at,delivery_mode,price_halalas,capacity,status)
     values($1,$2,$3,$4,$5,'online',0,$6,$7) returning id`,
    [spec.course ?? f.course.id, iso(starts), iso(ends), iso(spec.opens ?? -10 * DAY), iso(spec.closes ?? starts - DAY), spec.capacity ?? 10, spec.status ?? 'published'])).rows[0];
  const learners = [4, 5, 6, 7, 8, 9];
  for (let i = 0; i < (spec.occupied ?? 0); i++) await f.db.query("insert into public.enrollments(learner_id,offering_id,status) values($1,$2,'active')", [userId(learners[i]), row.id]);
  for (let i = 0; i < (spec.cancelled ?? 0); i++) await f.db.query("insert into public.enrollments(learner_id,offering_id,status) values($1,$2,'cancelled')", [userId(learners[learners.length - 1 - i]), row.id]);
  if (spec.trainer) await f.db.query("insert into private.offering_trainers(offering_id,trainer_id,assigned_by,reason) values($1,$2,$3,'Test assignment')", [row.id, userId(3), userId(1)]);
  for (let i = 0; i < (spec.sessions ?? 0); i++)
    await f.db.query('insert into private.training_sessions(offering_id,title,starts_at,ends_at) values($1,$2,$3,$4)', [row.id, `Session ${i + 1}`, iso(starts + i * 5 * HOUR), iso(starts + i * 5 * HOUR + 2 * HOUR)]);
  return row.id;
}
/** Extra learners, and the fixture's own offering put away (archived) so each test sees only the offerings it creates. */
async function users(f: Fixture) {
  await f.db.exec('reset role');
  for (const n of [6, 7, 8, 9]) await createUser(f.db, n);
  await f.db.query('alter table public.offerings disable trigger user');
  await f.db.query("update public.offerings set status='archived' where id=$1", [f.offering.id]);
  await f.db.query('alter table public.offerings enable trigger user');
}
const admin = (f: Fixture) => asUser(f.db, 2, { aal: 'aal2' });
const dash = (f: Fixture, args: Record<string, unknown> = {}) => {
  const a = { search_text: '', status_filter: '', course_filter: null, trainer_filter: null, from_date: null, to_date: null, quick_filter: '', row_limit: 25, ...args };
  return rpc(f.db, 'enrollment_dashboard($1,$2,$3,$4,$5,$6,$7,$8)', [a.search_text, a.status_filter, a.course_filter, a.trainer_filter, a.from_date, a.to_date, a.quick_filter, a.row_limit]);
};
const titles = (d: { rows: Array<{ id: string }> }, ids: Record<string, string>) => d.rows.map(r => Object.entries(ids).find(([, id]) => id === r.id)?.[0]);

test('the pure rules agree: TypeScript and the database give the same state for every case, including the exact closing instant', async () => {
  const f = await productFixture();
  try {
    await f.db.exec('reset role');
    const now = new Date('2026-12-13T10:00:00Z');
    const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
    const cases: Array<{ status: string; opens: string | null; closes: string | null; capacity: number; occupied: number; expect: string }> = [
      { status: 'published', opens: at(-DAY), closes: at(DAY), capacity: 10, occupied: 3, expect: 'open' },
      { status: 'published', opens: at(HOUR), closes: at(DAY), capacity: 10, occupied: 0, expect: 'not_open' },
      { status: 'published', opens: at(0), closes: at(DAY), capacity: 10, occupied: 0, expect: 'open' },      // opens exactly now: already open
      { status: 'published', opens: at(-DAY), closes: at(1), capacity: 10, occupied: 0, expect: 'open' },      // one millisecond left
      { status: 'published', opens: at(-DAY), closes: at(0), capacity: 10, occupied: 0, expect: 'closed' },    // the closing instant is closed
      { status: 'published', opens: at(-DAY), closes: at(-1), capacity: 10, occupied: 0, expect: 'closed' },
      { status: 'published', opens: at(-DAY), closes: at(DAY), capacity: 10, occupied: 10, expect: 'full' },
      { status: 'published', opens: at(-DAY), closes: at(DAY), capacity: 10, occupied: 11, expect: 'full' },
      { status: 'published', opens: at(-DAY), closes: at(DAY), capacity: 0, occupied: 0, expect: 'full' },     // no seats at all
      { status: 'published', opens: at(-DAY), closes: at(-HOUR), capacity: 10, occupied: 10, expect: 'closed' }, // full but the window ended
      { status: 'published', opens: at(HOUR), closes: at(DAY), capacity: 10, occupied: 10, expect: 'not_open' },
      { status: 'closed', opens: at(-DAY), closes: at(DAY), capacity: 10, occupied: 0, expect: 'closed' },
      { status: 'archived', opens: at(-DAY), closes: at(DAY), capacity: 10, occupied: 0, expect: 'closed' },
      { status: 'draft', opens: null, closes: null, capacity: 10, occupied: 0, expect: 'unpublished' },
      { status: 'published', opens: null, closes: null, capacity: 10, occupied: 0, expect: 'unpublished' },
    ];
    for (const c of cases) {
      const sql = (await f.db.query<{ s: string }>('select private.registration_state($1,$2,$3,$4,$5,$6) s', [c.status, c.opens, c.closes, c.capacity, c.occupied, now.toISOString()])).rows[0].s;
      assert.equal(sql, c.expect, `database ${JSON.stringify(c)}`);
      assert.equal(registrationState({ status: c.status, opens: c.opens, closes: c.closes, capacity: c.capacity, occupied: c.occupied, now }), c.expect, `typescript ${JSON.stringify(c)}`);
    }
    for (const [status, starts, ends, expect] of [['published', at(HOUR), at(DAY), 'upcoming'], ['published', at(0), at(DAY), 'running'], ['published', at(-DAY), at(0), 'ended'],
      ['published', at(-DAY), at(-HOUR), 'ended'], ['draft', at(HOUR), at(DAY), 'draft'], ['archived', at(-DAY), at(-HOUR), 'archived']] as const) {
      assert.equal((await f.db.query<{ p: string }>('select private.offering_phase($1,$2,$3,$4) p', [status, starts, ends, now.toISOString()])).rows[0].p, expect);
      assert.equal(offeringPhase(status, starts, ends, now), expect);
    }
    for (const [occupied, capacity, expect] of [[0, 10, 0], [3, 10, 30], [10, 10, 100], [12, 10, 120], [1, 3, 33.3], [2, 3, 66.7], [0, 0, null], [5, 0, null]] as const) {
      const sql = (await f.db.query<{ p: string | null }>('select private.occupancy_percent($1,$2) p', [occupied, capacity])).rows[0].p;
      assert.equal(sql === null ? null : Number(sql), expect, `database ${occupied}/${capacity}`);
      assert.equal(occupancyPercent(occupied, capacity), expect, `typescript ${occupied}/${capacity}`);
    }
  } finally { await f.db.close(); }
});

test('cards count what they say and the table is ordered by the nearest registration close', async () => {
  const f = await productFixture();
  try {
    await users(f);
    const ids: Record<string, string> = {};
    ids.openFar = await addOffering(f, { closes: 10 * DAY, starts: 12 * DAY, capacity: 10, occupied: 2, trainer: true, sessions: 1 });
    ids.closing48 = await addOffering(f, { closes: 2 * DAY - 2 * HOUR, starts: 4 * DAY, capacity: 10, occupied: 1, trainer: true, sessions: 1 });
    ids.closing30 = await addOffering(f, { closes: 30 * HOUR, starts: 3 * DAY, capacity: 4, occupied: 3, trainer: true, sessions: 1 });
    ids.full = await addOffering(f, { closes: 5 * DAY, starts: 6 * DAY, capacity: 2, occupied: 2, cancelled: 1, trainer: true, sessions: 1 });
    ids.notOpen = await addOffering(f, { opens: 2 * DAY, closes: 8 * DAY, starts: 9 * DAY, capacity: 10, trainer: true, sessions: 1 });
    ids.closed = await addOffering(f, { opens: -20 * DAY, closes: -2 * DAY, starts: 2 * DAY, capacity: 10, occupied: 4, trainer: true, sessions: 1 });
    ids.running = await addOffering(f, { opens: -20 * DAY, closes: -6 * DAY, starts: -2 * HOUR, ends: 2 * HOUR, capacity: 10, occupied: 5, trainer: true, sessions: 1 });
    ids.longEnded = await addOffering(f, { opens: -200 * DAY, closes: -150 * DAY, starts: -140 * DAY, capacity: 10, occupied: 1, trainer: true, sessions: 1 });
    ids.draft = await addOffering(f, { status: 'draft', capacity: 10 });
    await admin(f);
    const d = await dash(f);
    // closing30 (30 h) < closing48 (46 h) < openFar (10 d): open ones first by closing time, then not-yet-open, then full, then closed (latest first).
    assert.deepEqual(titles(d, ids), ['closing30', 'closing48', 'openFar', 'notOpen', 'full', 'closed', 'running'], 'the 90-day default leaves out longEnded; drafts are never listed');
    assert.equal(d.total, 7);
    // The offering already holding 3 of 4 seats is open; the one with 2 of 2 is full.
    assert.equal(d.cards.open_now, 3);
    assert.equal(d.cards.closing_72h, 2);
    assert.equal(d.cards.full, 1);
    assert.equal(d.cards.starting_7d, 4, 'closing30, closing48, full and closed start within 7 days (the closed one still counts as starting)');
    // Seats of upcoming/running offerings only: openFar 10, closing48 10, closing30 4, full 2, notOpen 10, closed 10, running 10 = 56; occupied 2+1+3+2+0+4+5 = 17.
    assert.equal(d.cards.seats_capacity, 56);
    assert.equal(d.cards.seats_occupied, 17);
    assert.equal(d.cards.seats_percent, 30.4);
    const row = (key: string) => d.rows.find((r: { id: string }) => r.id === ids[key]);
    assert.equal(row('closing30').remaining, 1);
    assert.equal(row('closing30').occupancy_percent, 75);
    assert.equal(row('full').remaining, 0);
    assert.equal(row('full').occupied, 2, 'a cancelled enrolment does not hold a seat');
    assert.equal(row('full').cancelled, 1);
    assert.equal(row('full').registration_state, 'full');
    assert.equal(row('notOpen').registration_state, 'not_open');
    assert.equal(row('closed').registration_state, 'closed');
    assert.equal(row('running').phase, 'running');
    assert.equal(row('openFar').trainers, 'Test trainer');
    assert.equal(row('openFar').sessions_total, 1);
    assert.equal(row('openFar').sessions_delivered, 0);
    // Registrations this week: every enrolment above was created just now.
    assert.equal(d.cards.weekly.this_week, 2 + 1 + 3 + 2 + 1 + 4 + 5 + 1, 'all created now, cancelled ones included');
    assert.equal(d.cards.weekly.previous_week, 0);
    await f.db.exec('reset role');
    await f.db.query("update public.enrollments set created_at=now()-interval '10 days' where offering_id=$1", [ids.openFar]);
    await admin(f);
    const later = await dash(f);
    assert.equal(later.cards.weekly.previous_week, 2, 'the week before is compared');
    assert.equal(later.cards.weekly.this_week, d.cards.weekly.this_week - 2);
  } finally { await f.db.close(); }
});

test('alerts: low fill near closing, missing trainer or sessions, starting soon while open, and sessions never started', async () => {
  const f = await productFixture();
  try {
    await users(f);
    const ids: Record<string, string> = {};
    ids.lowFill = await addOffering(f, { closes: 40 * HOUR, starts: 3 * DAY, capacity: 10, occupied: 4, trainer: true, sessions: 1 });
    ids.halfFull = await addOffering(f, { closes: 40 * HOUR, starts: 3 * DAY, capacity: 10, occupied: 5, trainer: true, sessions: 1 });
    ids.farClose = await addOffering(f, { closes: 60 * HOUR, starts: 5 * DAY, capacity: 10, occupied: 0, trainer: true, sessions: 1 });
    ids.noTrainer = await addOffering(f, { closes: 9 * DAY, starts: 10 * DAY, capacity: 10, trainer: false, sessions: 1 });
    ids.noSessions = await addOffering(f, { closes: 9 * DAY, starts: 10 * DAY, capacity: 10, trainer: true, sessions: 0 });
    ids.soon = await addOffering(f, { closes: 30 * HOUR, starts: 36 * HOUR, capacity: 10, occupied: 6, trainer: true, sessions: 1 });
    ids.soonButClosed = await addOffering(f, { opens: -10 * DAY, closes: -HOUR, starts: 36 * HOUR, capacity: 10, occupied: 6, trainer: true, sessions: 1 });
    ids.draftNoTrainer = await addOffering(f, { status: 'draft', trainer: false, sessions: 0 });
    // A session that ended three hours ago with no recorded start.
    ids.past = await addOffering(f, { opens: -10 * DAY, closes: -5 * DAY, starts: -5 * HOUR, ends: HOUR, capacity: 10, occupied: 2, trainer: true, sessions: 1 });
    await admin(f);
    const { alerts } = await dash(f);
    const lowFill = alerts.low_fill.map((a: { offering_id: string }) => a.offering_id);
    assert.ok(lowFill.includes(ids.lowFill), 'under 50% and closing within 48 hours');
    assert.ok(!lowFill.includes(ids.soon), '6 of 10 is above the threshold');
    assert.ok(!lowFill.includes(ids.halfFull), '5 of 10 is exactly 50%, not under');
    assert.ok(!lowFill.includes(ids.farClose), 'closes in 60 hours');
    assert.ok(!lowFill.includes(ids.soonButClosed), 'already closed');
    const incomplete = Object.fromEntries(alerts.incomplete.map((a: { offering_id: string; no_trainer: boolean; no_sessions: boolean }) => [a.offering_id, a]));
    assert.equal(incomplete[ids.noTrainer].no_trainer, true);
    assert.equal(incomplete[ids.noTrainer].no_sessions, false);
    assert.equal(incomplete[ids.noSessions].no_sessions, true);
    assert.equal(incomplete[ids.draftNoTrainer], undefined, 'only published offerings are checked');
    const starting = alerts.starting_open.map((a: { offering_id: string }) => a.offering_id);
    assert.deepEqual(starting, [ids.soon], 'starts within 48 hours and registration is still open (the closed one is not)');
    assert.equal(alerts.undelivered.length, 1);
    assert.equal(alerts.undelivered[0].offering_id, ids.past);
    assert.equal(alerts.undelivered[0].problem, 'not_started');
  } finally { await f.db.close(); }
});

test('filters: status, course, trainer, dates, search (wildcards are literal), quick cards and the row limit', async () => {
  const f = await productFixture();
  try {
    await users(f);
    await f.db.exec('reset role');
    const other = (await f.db.query<{ id: string }>("insert into public.courses(slug,title,summary,status) values('other-course','Other 100% course','A second course used by the filter tests.','published') returning id")).rows[0].id;
    const ids: Record<string, string> = {};
    ids.a = await addOffering(f, { closes: 5 * DAY, starts: 8 * DAY, trainer: true, sessions: 1 });
    ids.b = await addOffering(f, { closes: 3 * DAY, starts: 6 * DAY, course: other, trainer: false });
    ids.running = await addOffering(f, { opens: -20 * DAY, closes: -6 * DAY, starts: -2 * HOUR, ends: 2 * HOUR, course: other });
    ids.ended = await addOffering(f, { opens: -30 * DAY, closes: -20 * DAY, starts: -15 * DAY, ends: -14 * DAY });
    await admin(f);
    assert.deepEqual(titles(await dash(f, { status_filter: 'open' }), ids), ['b', 'a']);
    assert.deepEqual(titles(await dash(f, { status_filter: 'upcoming' }), ids).sort(), ['a', 'b']);
    assert.deepEqual(titles(await dash(f, { status_filter: 'running' }), ids), ['running']);
    assert.deepEqual(titles(await dash(f, { status_filter: 'ended' }), ids), ['ended']);
    assert.deepEqual(titles(await dash(f, { course_filter: other }), ids).sort(), ['b', 'running']);
    assert.deepEqual(titles(await dash(f, { trainer_filter: userId(3) }), ids), ['a'], 'assigned trainer');
    assert.deepEqual(titles(await dash(f, { search_text: 'other' }), ids).sort(), ['b', 'running']);
    assert.equal((await dash(f, { search_text: 'Oth%' })).total, 0, 'a wildcard is not a wildcard');
    assert.equal((await dash(f, { search_text: '100%' })).total, 2, 'a literal percent sign in a title matches');
    assert.equal((await dash(f, { search_text: '_ther' })).total, 0);
    // Drafts only appear when asked for, are marked unpublished, and never raise an alert.
    ids.draft = await addOffering(f, { status: 'draft', trainer: false, sessions: 0 });
    await admin(f);
    assert.ok(!titles(await dash(f), ids).includes('draft'));
    assert.deepEqual(titles(await dash(f, { status_filter: 'draft' }), ids), ['draft']);
    const draftRow = (await dash(f, { status_filter: 'draft' })).rows[0];
    assert.equal(draftRow.registration_state, 'unpublished');
    assert.equal(draftRow.phase, 'draft');
    assert.ok(!(await dash(f)).alerts.incomplete.some((a: { offering_id: string }) => a.offering_id === ids.draft));
    // Dates: the 90-day default hides an older offering; an explicit start date brings it back, and the range is by start day (Makkah).
    await f.db.exec('reset role');
    ids.old = await addOffering(f, { opens: -300 * DAY, closes: -250 * DAY, starts: -200 * DAY, ends: -199 * DAY });
    await admin(f);
    assert.ok(!titles(await dash(f), ids).includes('old'));
    const day = (ms: number) => new Date(Date.now() + ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
    assert.ok(titles(await dash(f, { from_date: day(-201 * DAY) }), ids).includes('old'));
    assert.deepEqual(titles(await dash(f, { from_date: day(-16 * DAY), to_date: day(-14 * DAY) }), ids), ['ended']);
    // Quick cards.
    assert.deepEqual(titles(await dash(f, { quick_filter: 'closing72' }), ids), ['b'], 'closes in 3 days minus nothing: 72 hours is the limit');
    assert.deepEqual(titles(await dash(f, { quick_filter: 'starting7' }), ids), ['b']);
    // Row limit and has_more.
    const page = await dash(f, { row_limit: 2 });
    assert.equal(page.rows.length, 2);
    assert.equal(page.has_more, true);
    assert.equal(page.total, 4);
    for (const bad of [{ status_filter: 'weird' }, { quick_filter: 'x' }, { row_limit: 0 }, { row_limit: 2001 }, { search_text: 'x'.repeat(161) }, { from_date: '2026-12-10', to_date: '2026-12-01' }]) {
      await assert.rejects(dash(f, bad), { code: '22023' }, JSON.stringify(bad));
    }
  } finally { await f.db.close(); }
});

test('only registrations.manage reads the dashboard, the reports and the exports; trainers and support are refused by the database', async () => {
  const f = await productFixture();
  try {
    await users(f);
    const offering = await addOffering(f, { occupied: 1, trainer: true, sessions: 1 });
    await asUser(f.db, 1, { aal: 'aal2' });
    await rpc(f.db, 'admin_set_role($1,$2,true,$3)', [userId(5), 'support', 'Support account without registrations.manage']);
    const calls: Array<[string, unknown[]]> = [
      ['enrollment_dashboard()', []], ['enrollment_dashboard_export()', []], ['offering_report($1)', [offering]], ['offering_report_export($1,$2)', [offering, 'csv']], ['course_report($1)', [f.course.id]],
    ];
    for (const n of [3, 5, 4]) {
      await asUser(f.db, n, { aal: n === 4 ? 'aal1' : 'aal2' });
      for (const [call, args] of calls) await assert.rejects(rpc(f.db, call, args), { code: '42501' }, `user ${n} ${call}`);
    }
    await asAnon(f.db);
    for (const [call, args] of calls) await assert.rejects(rpc(f.db, call, args), /permission denied|denied/i, `anonymous ${call}`);
    for (const fn of ['enrollment_dashboard', 'enrollment_dashboard_export', 'offering_report', 'offering_report_export', 'course_report'])
      assert.equal((await f.db.query<{ ok: boolean }>(`select has_function_privilege('anon', p.oid, 'execute') ok from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=$1`, [fn])).rows.every(r => !r.ok), true, `anon has no execute on ${fn}`);
    await admin(f);
    for (const [call, args] of calls) await rpc(f.db, call, args);
    // Unknown ids are 22023, not a leak.
    await assert.rejects(rpc(f.db, 'offering_report($1)', ['99999999-9999-4999-8999-999999999999']), { code: '22023' });
    await assert.rejects(rpc(f.db, 'course_report($1)', ['99999999-9999-4999-8999-999999999999']), { code: '22023' });
    await assert.rejects(rpc(f.db, 'offering_report_export($1,$2)', [offering, 'xlsx']), { code: '22023' });
  } finally { await f.db.close(); }
});

test('the dashboard export carries the same filters, is audited with them, says when the cap cut rows, and is rate limited', async () => {
  const f = await productFixture();
  try {
    await users(f);
    for (let i = 0; i < 3; i++) await addOffering(f, { closes: (3 + i) * DAY, starts: (6 + i) * DAY, trainer: true, sessions: 1 });
    await admin(f);
    const exported = await rpc(f.db, 'enrollment_dashboard_export($1,$2,$3,$4,$5,$6,$7)', ['', 'open', null, null, null, null, '']);
    assert.equal(exported.rows.length, 3);
    assert.equal(exported.truncated, false);
    assert.equal(exported.total, (await dash(f, { status_filter: 'open' })).total);
    await f.db.exec('reset role');
    const logged = (await f.db.query<{ details: Record<string, unknown> }>("select details from private.audit_events where action='enrollments.dashboard_export'")).rows;
    assert.equal(logged.length, 1);
    assert.equal(logged[0].details.rows, 3);
    assert.equal(logged[0].details.status, 'open');
    assert.equal(logged[0].details.truncated, false);
    await admin(f);
    for (let i = 0; i < 4; i++) await rpc(f.db, 'enrollment_dashboard_export()');
    await assert.rejects(rpc(f.db, 'enrollment_dashboard_export()'), { code: 'PT429' });
  } finally { await f.db.close(); }
});

/** A finished offering with one session, a trainer, two learners (one present the whole time, one half), an assignment-free setup. */
async function finishedOffering(f: Fixture) {
  const enrollmentA = await f.enroll();
  await f.db.exec('reset role');
  await createUser(f.db, 6);
  const enrollmentB = (await f.db.query<{ id: string }>("insert into public.enrollments(learner_id,offering_id,status,accepted_terms_version_id) select $1,$2,'active',accepted_terms_version_id from public.enrollments where id=$3 returning id",
    [userId(6), f.offering.id, enrollmentA])).rows[0].id;
  await f.db.query("update private.training_sessions set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T10:00:00Z' where id=$1", [f.session.id]);
  await f.db.query('alter table public.offerings disable trigger user');
  await f.db.query("update public.offerings set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T13:00:00Z',registration_opens_at='2019-12-01T00:00:00Z',registration_closes_at='2019-12-31T00:00:00Z',capacity=5 where id=$1", [f.offering.id]);
  await f.db.query('alter table public.offerings enable trigger user');
  const start = Date.parse('2020-01-01T09:00:00Z') / 1000;
  await asUser(f.db, 3, { aal: 'aal2' });
  await rpc(f.db, 'learning_attendance_save($1,$2,$3,$4,$5)', [enrollmentA, f.session.id, JSON.stringify([{ start, end: start + 3600 }]), 0, 'Reviewed manual attendance']);
  await rpc(f.db, 'learning_attendance_save($1,$2,$3,$4,$5)', [enrollmentB, f.session.id, JSON.stringify([{ start, end: start + 1800 }]), 0, 'Reviewed manual attendance']);
  return { enrollmentA, enrollmentB };
}

test('the offering report matches certificate_eligibility, the trainer roster and the learner page, and counts certificates the same way', async () => {
  const f = await productFixture();
  try {
    const { enrollmentA, enrollmentB } = await finishedOffering(f);
    await asUser(f.db, 2, { aal: 'aal2' });
    const cert = await rpc(f.db, 'certificate_issue($1,$2)', [enrollmentA, 'Completion reviewed against saved terms']);
    const report = await rpc(f.db, 'offering_report($1)', [f.offering.id]);
    const byId = Object.fromEntries(report.roster.map((r: { enrollment_id: string }) => [r.enrollment_id, r]));
    // Eligibility and reasons come from private.certificate_eligibility.
    await f.db.exec('reset role');
    const eligibility = async (id: string) => (await f.db.query<{ r: any }>('select private.certificate_eligibility($1) r', [id])).rows[0].r;
    const a = await eligibility(enrollmentA), b = await eligibility(enrollmentB);
    assert.equal(byId[enrollmentA].eligible, a.eligible);
    assert.equal(byId[enrollmentB].eligible, b.eligible);
    assert.equal(a.eligible, true);
    assert.equal(b.eligible, false);
    assert.deepEqual(byId[enrollmentB].reasons, ['attendance'], '30 of 60 minutes is below the threshold');
    assert.deepEqual(byId[enrollmentA].reasons, []);
    // Attendance equals the trainer's roster (the same effective-end rule) and the learner page's seconds.
    await asUser(f.db, 3, { aal: 'aal2' });
    const roster = await rpc(f.db, 'trainer_roster($1)', [f.offering.id]);
    for (const row of roster.rows) assert.equal(byId[row.enrollment_id].attendance_percent, row.attendance_percent, 'roster vs report');
    assert.equal(byId[enrollmentA].attendance_percent, 100);
    assert.equal(byId[enrollmentB].attendance_percent, 50);
    assert.equal(report.summary.attendance_percent, 75, 'seconds are pooled: 5400 of 7200');
    await admin(f);
    const detailA = await rpc(f.db, 'learner_detail($1)', [byId[enrollmentA].learner_id]);
    const attended = detailA.enrollments[0].attendance[0];
    assert.equal(Math.round((100 * attended.attended_seconds) / attended.scheduled_seconds), byId[enrollmentA].attendance_percent, 'learner page vs report');
    // Certificates: the report, the dashboard row and the course report all say 1, and the learner page lists the same certificate.
    assert.equal(report.summary.certificates_issued, 1);
    assert.equal(byId[enrollmentA].certificate.verification_code, cert.verification_code ?? byId[enrollmentA].certificate.verification_code);
    assert.deepEqual(detailA.enrollments[0].certificates.map((c: { id: string }) => c.id), [byId[enrollmentA].certificate.id]);
    const row = (await dash(f, { from_date: '2019-12-01' })).rows.find((r: { id: string }) => r.id === f.offering.id);
    assert.equal(row.certificates, 1);
    assert.equal(row.attendance_percent, report.summary.attendance_percent, 'dashboard vs report');
    assert.equal(row.sessions_total, 1);
    assert.equal((await rpc(f.db, 'course_report($1)', [f.course.id])).summary.certificates, 1);
    // Summary figures.
    assert.equal(report.summary.eligible, 1);
    assert.equal(report.summary.active, 2);
    assert.equal(report.offering.occupied, 2);
    assert.equal(report.offering.remaining, 3);
    assert.equal(report.offering.occupancy_percent, 40);
    assert.equal(report.roster.length, 2);
    assert.equal(report.roster_truncated, false);
    assert.ok(report.curve.length >= 1);
    assert.equal(report.curve.reduce((sum: number, p: { count: number }) => sum + p.count, 0), 2, 'every registration is on the curve exactly once');
  } finally { await f.db.close(); }
});

test('the report export and print are audited and rate limited; the course report aggregates its offerings', async () => {
  const f = await productFixture();
  try {
    await users(f);
    const a = await addOffering(f, { closes: 2 * DAY, starts: 5 * DAY, capacity: 4, occupied: 2, trainer: true, sessions: 1 });
    await f.db.exec('reset role');
    await f.db.query("update public.enrollments set status='completed' where offering_id=$1 and learner_id=$2", [a, userId(4)]);
    const b = await addOffering(f, { closes: 3 * DAY, starts: 6 * DAY, capacity: 10, occupied: 5, cancelled: 1, trainer: true, sessions: 1 });
    await addOffering(f, { status: 'draft' });
    await admin(f);
    const course = await rpc(f.db, 'course_report($1)', [f.course.id]);
    const baseline = course.rows.length;
    assert.equal(course.summary.offerings, baseline, 'drafts are not part of the course report');
    assert.ok(course.rows.some((r: { id: string }) => r.id === a) && course.rows.some((r: { id: string }) => r.id === b));
    const mine = course.rows.filter((r: { id: string }) => [a, b].includes(r.id));
    assert.equal(mine.length, 2);
    // Mean of per-offering percentages (50% and 50%), completion over not-cancelled enrolments (1 of 2 + 0 of 5 = 1 of 7 here, plus the fixture offering's none).
    assert.equal(course.summary.enrolled, 2 + 5);
    assert.equal(course.summary.completion_percent, Math.round(1000 / 7) / 10);
    const seats = course.rows.filter((r: { capacity: number }) => r.capacity > 0) as Array<{ capacity: number; occupied: number; occupancy_percent: number }>;
    const weighted = Math.round((1000 * seats.reduce((t, r) => t + r.occupied, 0)) / seats.reduce((t, r) => t + r.capacity, 0)) / 10;
    assert.equal(course.summary.weighted_occupancy, weighted, 'all seats taken over all seats offered');
    assert.equal(course.summary.total_capacity, seats.reduce((t, r) => t + r.capacity, 0));
    const simple = Math.round((seats.reduce((t, r) => t + r.occupancy_percent, 0) / seats.length) * 10) / 10;
    assert.notEqual(course.summary.weighted_occupancy, simple, 'the small offering must not weigh as much as the large one');
    assert.equal(course.summary.max_occupancy, Math.max(...seats.map(r => r.occupancy_percent)));
    assert.equal(course.summary.min_occupancy, Math.min(...seats.map(r => r.occupancy_percent)));
    assert.equal(course.rows.find((r: { id: string }) => r.id === a).occupancy_percent, 50);
    assert.equal(course.rows.find((r: { id: string }) => r.id === b).occupancy_percent, 50);
    const csv = await rpc(f.db, 'offering_report_export($1,$2)', [a, 'csv']);
    assert.equal(csv.roster.length, 2);
    await rpc(f.db, 'offering_report_export($1,$2)', [a, 'print']);
    await f.db.exec('reset role');
    const logged = (await f.db.query<{ action: string; details: Record<string, unknown> }>("select action, details from private.audit_events where action like 'enrollments.report_%' order by created_at")).rows;
    assert.deepEqual(logged.map(l => l.action), ['enrollments.report_exported', 'enrollments.report_printed']);
    assert.equal(logged[0].details.offering_id, a);
    assert.equal(logged[0].details.rows, 2);
    await admin(f);
    for (let i = 0; i < 8; i++) await rpc(f.db, 'offering_report_export($1,$2)', [a, 'csv']);
    await assert.rejects(rpc(f.db, 'offering_report_export($1,$2)', [a, 'csv']), { code: 'PT429' });
  } finally { await f.db.close(); }
});

test('an empty course and an offering with no registrations report zeros, not errors', async () => {
  const f = await productFixture();
  try {
    await users(f);
    const empty = await addOffering(f, { occupied: 0, trainer: true, sessions: 1 });
    await f.db.exec('reset role');
    const lonely = (await f.db.query<{ id: string }>("insert into public.courses(slug,title,summary,status) values('lonely-course','Lonely course','A course with no offerings at all.','published') returning id")).rows[0].id;
    await admin(f);
    const none = await rpc(f.db, 'course_report($1)', [lonely]);
    assert.equal(none.summary.offerings, 0);
    assert.deepEqual(none.rows, []);
    const report = await rpc(f.db, 'offering_report($1)', [empty]);
    assert.deepEqual(report.roster, []);
    assert.equal(report.summary.attendance_percent, null);
    assert.equal(report.summary.rating_average, null);
    assert.equal(report.offering.occupancy_percent, 0);
  } finally { await f.db.close(); }
});

test('performance: the dashboard, its export and a course report over 200 offerings with 1,200 registrations stay under two seconds', async () => {
  const f = await productFixture();
  try {
    await f.db.exec('reset role');
    for (const n of [6, 7, 8, 9]) await createUser(f.db, n);
    await f.db.exec(`
      insert into public.offerings(course_id,starts_at,ends_at,registration_opens_at,registration_closes_at,delivery_mode,price_halalas,capacity,status)
      select '${f.course.id}', now()+(g-100)*interval '1 day', now()+(g-100)*interval '1 day'+interval '4 hours', now()+(g-130)*interval '1 day', now()+(g-101)*interval '1 day','online',0,20,'published'
      from generate_series(1,200) g;
      insert into private.training_sessions(offering_id,title,starts_at,ends_at)
      select o.id,'Perf session',o.starts_at,o.ends_at from public.offerings o where o.id<>'${f.offering.id}';
      insert into private.offering_trainers(offering_id,trainer_id,assigned_by,reason)
      select o.id,'${userId(3)}','${userId(1)}','Performance data' from public.offerings o where o.id<>'${f.offering.id}';`);
    // Ten registrations per offering, spread over the five learners that exist (one row per learner per offering).
    for (const learner of [4, 5, 6, 7, 8, 9]) {
      await f.db.query(`insert into public.enrollments(learner_id,offering_id,status,created_at)
        select $1, o.id, (array['active','completed','cancelled','pending'])[1+(row_number() over (order by o.id))::int % 4], now()-(random()*20)*interval '1 day'
        from public.offerings o where o.id<>$2`, [userId(learner), f.offering.id]);
    }
    await f.db.exec('analyze');
    await admin(f);
    const timed = async <T>(label: string, run: () => Promise<T>): Promise<T> => {
      const started = performance.now();
      const result = await run();
      const ms = performance.now() - started;
      console.log(`# perf ${label}: ${ms.toFixed(0)} ms`);
      assert.ok(ms < 2000, `${label} took ${ms.toFixed(0)} ms`);
      return result;
    };
    const first = await timed('dashboard (default scope)', () => dash(f, { row_limit: 200 }));
    assert.ok(first.total >= 90, 'the 90-day default scope still covers a lot of rows');
    await timed('dashboard (all dates)', () => dash(f, { from_date: '2020-01-01', row_limit: 200 }));
    await timed('dashboard export', () => rpc(f.db, 'enrollment_dashboard_export($1,$2,$3,$4,$5,$6,$7)', ['', '', null, null, '2020-01-01', null, '']));
    await timed('course report', () => rpc(f.db, 'course_report($1)', [f.course.id]));
    await timed('offering report', () => rpc(f.db, 'offering_report($1)', [first.rows[0].id]));
  } finally { await f.db.close(); }
});
