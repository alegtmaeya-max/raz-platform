// Package 13 (performance): the four functions rewritten for launch scale return exactly what they returned before,
// on the realistic fixture (scripts/sql/scale-seed.sql: 3000 enrollments, 20000 attendance records, early-ended sessions,
// stale attendance versions, issued certificates). The "before" values are read just before the package 13 migration runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { createDatabase } from './helpers/database';

const SEED = readFileSync(new URL('../scripts/sql/scale-seed.sql', import.meta.url), 'utf8');
const ADMIN = '00000000-0000-4000-8000-000000000001';
const ADMIN_CLAIMS = JSON.stringify({ sub: ADMIN, role: 'authenticated', aal: 'aal2', session_id: '30000000-0000-4000-8000-000000000001' });
// Fixed windows, so the comparison does not depend on the seconds between the two reads.
const WINDOWS = ["now()-interval '30 days'", "now()-interval '60 days'"];

async function snapshot(db: PGlite) {
  const asOf = (await db.query<{ t: string }>("select date_trunc('hour', now())::text as t")).rows[0].t;
  const attendance = (await db.query<{ h: string; n: number }>(`select md5(string_agg(r::text, '|' order by r.enrollment_id)) as h, count(*)::int as n
    from private.attendance_rows((select array_agg(id) from public.offerings), $1::timestamptz) r`, [asOf])).rows[0];
  const eligibility = (await db.query<{ h: string; eligible: number }>(`select md5(string_agg(private.certificate_eligibility(e.id)::text, '|' order by e.id)) as h,
    count(*) filter (where (private.certificate_eligibility(e.id)->>'eligible')::boolean)::int as eligible from public.enrollments e`)).rows[0];
  const windows = [];
  for (const start of WINDOWS) {
    windows.push((await db.query<{ w: unknown }>(`select private.completion_window(date_trunc('hour', ${start}), date_trunc('hour', now()), 2000) as w`)).rows[0].w);
  }
  await db.query("select set_config('request.jwt.claims', $1, false)", [ADMIN_CLAIMS]);
  const attention = (await db.query<{ a: { certificates: unknown; certificates_total: number } }>('select private.staff_attention() as a')).rows[0].a;
  return { attendance, eligibility, windows, certificates: attention.certificates, certificatesTotal: attention.certificates_total };
}

test('launch-scale rewrites keep their results: attendance_rows, certificate_eligibility, completion_window, staff_attention', async () => {
  let before: Awaited<ReturnType<typeof snapshot>> | null = null;
  const db = await createDatabase({ beforeMigration: async (d, file) => {
    if (!file.startsWith('20261222100000')) return;
    await d.query("insert into auth.users(id,email,email_confirmed_at) values($1,'admin@example.test',now())", [ADMIN]);
    await d.query("insert into auth.sessions(id,user_id,aal) values('30000000-0000-4000-8000-000000000001',$1,'aal2')", [ADMIN]);
    await d.query('select private.bootstrap_first_admin($1,$2)', [ADMIN, 'Scale fixture admin']);
    await d.exec(SEED);
    before = await snapshot(d);
  } });
  try {
    assert.ok(before, 'the fixture was read before package 13');
    const b = before as unknown as Awaited<ReturnType<typeof snapshot>>;
    const counts = (await db.query<{ e: number; a: number; c: number }>(`select (select count(*)::int from public.enrollments) e,
      (select count(*)::int from private.learning_attendance) a, (select count(*)::int from private.certificates) c`)).rows[0];
    assert.equal(counts.e, 3000);
    assert.equal(counts.a, 20000);
    assert.ok(counts.c > 0 && b.eligibility.eligible > 0, 'the fixture has issued certificates and eligible learners');
    const after = await snapshot(db);
    assert.deepEqual(after.attendance, b.attendance);
    assert.deepEqual(after.eligibility, b.eligibility);
    assert.deepEqual(after.windows, b.windows);
    assert.deepEqual(after.certificates, b.certificates);
    assert.equal(after.certificatesTotal, b.certificatesTotal);
    assert.ok(Array.isArray(after.certificates) && after.certificates.length === 5 && after.certificatesTotal > 5, 'ready learners across many offerings');
  } finally { await db.close(); }
});

test('attendance_meets equals the attendance half of certificate_eligibility, and settled rows are decided by attendance alone', async () => {
  const db = await createDatabase();
  try {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'admin@example.test',now())", [ADMIN]);
    await db.exec(SEED);
    const compare = async () => (await db.query<{ meets: number; settled: number; n: number }>(`select
        count(*) filter (where m.meets is distinct from (private.certificate_eligibility(e.id)->>'meets_attendance')::boolean)::int as meets,
        count(*) filter (where m.settled and m.meets is distinct from (private.certificate_eligibility(e.id)->>'eligible')::boolean)::int as settled,
        count(*) filter (where m.settled)::int as n
      from public.enrollments e join private.attendance_meets(array(select id from public.enrollments)) m on m.enrollment_id=e.id`)).rows[0];
    const plain = await compare();
    assert.equal(plain.meets, 0);
    assert.equal(plain.settled, 0);
    assert.ok(plain.n > 0, 'the built-in rule settles ended enrollments');
    // A stricter course rule that requires assignments: those offerings are no longer settled, and attendance uses the higher minimum.
    await db.query(`insert into private.certificate_rule_versions(scope,course_id,version,min_attendance_bps,require_assessments,require_assignments,created_by)
      select 'course',c.id,1,9000,false,true,$1 from public.courses c where c.slug in ('scale-course-1','scale-course-2','scale-course-3')`, [ADMIN]);
    const strict = await compare();
    assert.equal(strict.meets, 0);
    assert.equal(strict.settled, 0);
    assert.ok(strict.n < plain.n, 'rule-bound offerings fall back to the full check');
  } finally { await db.close(); }
});
