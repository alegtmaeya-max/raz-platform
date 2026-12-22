import test from 'node:test';
import assert from 'node:assert/strict';
import { asAnon, asUser } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const root = async (f: Fixture) => { await f.db.exec('reset role'); };
const sql = async <T = any>(f: Fixture, text: string, params: unknown[] = []) => { await root(f); return (await f.db.query<T>(text, params)).rows; };
const ADMIN = { aal: 'aal2' as const };
async function startOffering(f: Fixture, startOffsetDays: number, endOffsetDays: number) {
  await root(f);
  await f.db.exec('set session_replication_role = replica');
  await f.db.query(`update public.offerings set starts_at=date_trunc('second',now())+($2::numeric*interval '1 day'),ends_at=date_trunc('second',now())+($3::numeric*interval '1 day'),registration_opens_at=date_trunc('second',now())+($2::numeric*interval '1 day')-interval '10 days',registration_closes_at=date_trunc('second',now())+($2::numeric*interval '1 day') where id=$1`, [f.offering.id, startOffsetDays, endOffsetDays]);
  await f.db.exec('set session_replication_role = origin');
}

test('withdrawal before the start frees the seat, keeps the record, is audited and is idempotent', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); const enrollment = await f.enroll();
    const before = (await sql(f, 'select private.training_occupied($1) n', [f.offering.id]))[0].n;
    await asUser(db, 4);
    const result = await rpc(db, 'learner_withdraw($1)', [enrollment]);
    assert.deepEqual(result, { id: enrollment, status: 'cancelled', already: false, after_start: false });
    const rows = await sql(f, 'select e.status, w.after_start from public.enrollments e join private.enrollment_withdrawals w on w.enrollment_id=e.id where e.id=$1', [enrollment]);
    assert.deepEqual(rows, [{ status: 'cancelled', after_start: false }]);
    assert.equal((await sql(f, 'select private.training_occupied($1) n', [f.offering.id]))[0].n, before - 1);
    const audit = await sql(f, "select details->>'enrollment_id' enrollment, details->>'after_start' after_start from private.audit_events where action='enrollment.withdrawn'");
    assert.deepEqual(audit, [{ enrollment, after_start: 'false' }]);
    await asUser(db, 4);
    assert.deepEqual(await rpc(db, 'learner_withdraw($1)', [enrollment]), { id: enrollment, status: 'cancelled', already: true });
    assert.equal((await sql(f, 'select count(*)::int n from private.enrollment_withdrawals where enrollment_id=$1', [enrollment]))[0].n, 1);
    // The cancelled enrollment no longer reaches the learner's dashboard or learning pages.
    await asUser(db, 4);
    assert.equal((await rpc(db, 'learner_dashboard()')).enrollments.length, 0);
  } finally { await db.close(); }
});

test('withdrawing after the batch started is allowed and recorded as such; after it ended it is refused', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await sql(f, 'update public.offerings set capacity=10 where id=$1', [f.offering.id]);
    await asUser(db, 4); const enrollment = await f.enroll();
    await asUser(db, 5); const other = await f.enroll();
    await startOffering(f, -1, 30);
    await asUser(db, 4);
    assert.equal((await rpc(db, 'learner_withdraw($1)', [enrollment])).after_start, true);
    await startOffering(f, -30, -1);
    await asUser(db, 5);
    await assert.rejects(db.query('select public.learner_withdraw($1)', [other]), { code: '23514' });
  } finally { await db.close(); }
});

test('only the owner of the enrollment can withdraw; visitors, other learners and staff are refused', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); const enrollment = await f.enroll();
    await asUser(db, 5);
    await assert.rejects(db.query('select public.learner_withdraw($1)', [enrollment]), { code: '42501' });
    await asUser(db, 3, ADMIN);
    await assert.rejects(db.query('select public.learner_withdraw($1)', [enrollment]), { code: '42501' });
    await asAnon(db);
    await assert.rejects(db.query('select public.learner_withdraw($1)', [enrollment]), { code: '42501' });
    assert.equal((await sql(f, 'select status from public.enrollments where id=$1', [enrollment]))[0].status, 'active');
  } finally { await db.close(); }
});

test('a completed enrollment or one with a certificate cannot be withdrawn', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); const enrollment = await f.enroll();
    await root(f);
    await db.query("update public.enrollments set status='completed' where id=$1", [enrollment]);
    await asUser(db, 4);
    await assert.rejects(db.query('select public.learner_withdraw($1)', [enrollment]), { code: '23514' });
    await root(f);
    await db.query("update public.enrollments set status='active' where id=$1", [enrollment]);
    await db.query(`insert into private.certificates(enrollment_id,verification_code,snapshot,issue_reason,issued_by)
      select $1,'${'A'.repeat(32)}','{}'::jsonb,'fixture certificate',e.learner_id from public.enrollments e where e.id=$1`, [enrollment]);
    await asUser(db, 4);
    await assert.rejects(db.query('select public.learner_withdraw($1)', [enrollment]), { code: '23514' });
  } finally { await db.close(); }
});

test('the function and its table are closed to visitors and to direct table access', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await root(f);
    const row = (await sql(f, `select has_function_privilege('anon','public.learner_withdraw(uuid)','execute') anon,
      has_function_privilege('authenticated','public.learner_withdraw(uuid)','execute') auth,
      has_function_privilege('service_role','public.learner_withdraw(uuid)','execute') service,
      has_table_privilege('authenticated','private.enrollment_withdrawals','select') table_read`))[0];
    assert.deepEqual(row, { anon: false, auth: true, service: false, table_read: false });
  } finally { await db.close(); }
});
