// Security review before payments: delegated administrators cannot act on accounts above them, uploads are bounded per learner,
// every CSV leaves an audit row, and new database objects start closed to visitors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, createDatabase, createUser, userId } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

const ADMIN = { aal: 'aal2' as const };
const DENIED = { code: '42501' };
const setRole = (db: PGlite, n: number, role: string, on = true) => rpc(db, 'admin_set_role($1,$2,$3,null)', [userId(n), role, on]);

/** 1 and 6: system administrators. 2: delegated manager (users.*, roles.manage). 3: training manager. 4: view-only staff. 5: learner. */
async function accounts() {
  const db = await createDatabase();
  for (let n = 1; n <= 6; n += 1) await createUser(db, n, { mfa: true });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), 'Isolated security fixture']);
  await asUser(db, 1, ADMIN);
  const manager = await rpc(db, 'role_save(null,$1,$2,$3,true,null)', ['مدير حسابات', '', ['users.view', 'users.manage', 'roles.manage']]);
  const viewer = await rpc(db, 'role_save(null,$1,$2,$3,true,null)', ['عارض', '', ['users.view']]);
  await setRole(db, 6, 'system_admin'); await setRole(db, 2, manager.name); await setRole(db, 3, 'training_admin'); await setRole(db, 4, viewer.name);
  await asUser(db, 2, ADMIN);
  return { db, viewer: viewer.name as string };
}
const statusOf = async (db: PGlite, n: number) => (await db.query<{ status: string }>('select status from private.access_subjects where user_id=$1', [userId(n)])).rows[0].status;

test('a delegated manager cannot disable, enable or sign out an account with more permissions', async () => {
  const { db } = await accounts();
  try {
    for (const target of [1, 3]) {
      await assert.rejects(rpc(db, 'admin_set_account_status($1,false,$2)', [userId(target), 'Attempt']), DENIED, `disable ${target}`);
      await assert.rejects(rpc(db, 'admin_revoke_sessions($1,$2)', [userId(target), 'Attempt']), DENIED, `sign out ${target}`);
      await assert.rejects(rpc(db, 'admin_users_check_status($1,false)', [userId(target)]), DENIED, `preflight ${target}`);
    }
    await asUser(db, 1, ADMIN); await rpc(db, 'admin_set_account_status($1,false,$2)', [userId(3), 'Closed by administrator']);
    await asUser(db, 2, ADMIN);
    await assert.rejects(rpc(db, 'admin_set_account_status($1,true,$2)', [userId(3), 'Attempt']), DENIED, 'enable again');
    await db.exec('reset role');
    assert.equal(await statusOf(db, 1), 'active'); assert.equal(await statusOf(db, 3), 'disabled');
  } finally { await db.close(); }
});

test('a delegated manager still manages learners and staff within their own permissions', async () => {
  const { db } = await accounts();
  try {
    for (const target of [4, 5]) {
      await rpc(db, 'admin_revoke_sessions($1,$2)', [userId(target), 'Lost device']);
      await rpc(db, 'admin_users_check_status($1,false)', [userId(target)]);
      await rpc(db, 'admin_set_account_status($1,false,$2)', [userId(target), 'Left the center']);
    }
    await db.exec('reset role');
    assert.equal(await statusOf(db, 4), 'disabled'); assert.equal(await statusOf(db, 5), 'disabled');
  } finally { await db.close(); }
});

test('a delegated manager cannot rename or mark the e-mail of an account with more permissions', async () => {
  const { db } = await accounts();
  try {
    await assert.rejects(rpc(db, 'admin_users_set_name($1,$2)', [userId(1), 'اسم آخر']), DENIED);
    await assert.rejects(rpc(db, 'admin_users_finish_email($1,$2)', [userId(1), 'fixture1@example.test']), DENIED);
    await rpc(db, 'admin_users_set_name($1,$2)', [userId(5), 'متدرب جديد']);
  } finally { await db.close(); }
});

test('a role manager cannot take away a role carrying permissions they do not hold', async () => {
  const { db, viewer } = await accounts();
  try {
    await assert.rejects(setRole(db, 3, 'training_admin', false), DENIED);
    await setRole(db, 4, viewer, false);
    await asUser(db, 1, ADMIN); await setRole(db, 3, 'training_admin', false);
  } finally { await db.close(); }
});

test('a learner cannot fill the storage by inventing new submission ids', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await f.enroll();
    await asUser(db, 3, ADMIN);
    const publish = async () => { const id = randomUUID(); await rpc(db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, f.offering.id, 'Report', 'Upload your report as a document.', '2020-01-01', '2099-01-01', 2, 100, 70]); return id; };
    const first = await publish(), second = await publish();
    await asUser(db, 4);
    const prepare = (assignment: string, request: string) => rpc(db, `file_upload_prepare('submission',$1,'a.pdf','application/pdf',10,$2)`, [assignment, request]);
    for (let i = 0; i < 10; i += 1) await prepare(first, randomUUID());
    await assert.rejects(prepare(first, randomUUID()), { code: '23514' }, 'the eleventh file not handed in');
    const request = randomUUID();
    for (let i = 0; i < 5; i += 1) await prepare(second, request); // another assignment has its own allowance
  } finally { await db.close(); }
});

test('files already handed in do not use up the allowance of the next attempt', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await f.enroll();
    await asUser(db, 3, ADMIN);
    const assignment = randomUUID();
    await rpc(db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [assignment, f.offering.id, 'Report', 'Upload your report as a document.', '2020-01-01', '2099-01-01', 5, 100, 70]);
    await db.exec('reset role');
    // Three earlier attempts of five handed-in files each.
    const enrollment = (await db.query<{ id: string }>('select id from public.enrollments where learner_id=$1', [userId(4)])).rows[0].id;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await db.query(`insert into private.learning_files(purpose,offering_id,assignment_id,enrollment_id,submission_id,uploader,display_name,mime_type,size_bytes,status,attached,confirmed_at)
        select 'submission',$1,$2,$3,$4,$5,'a.pdf','application/pdf',10,'ready',true,now() from generate_series(1,5)`, [f.offering.id, assignment, enrollment, randomUUID(), userId(4)]);
    }
    await asUser(db, 4);
    const request = randomUUID();
    for (let i = 0; i < 5; i += 1) await rpc(db, `file_upload_prepare('submission',$1,'a.pdf','application/pdf',10,$2)`, [assignment, request]);
  } finally { await db.close(); }
});

test('the learning report download is written to the audit log and shares the download limit', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); await assert.rejects(rpc(db, 'learning_export_log($1,$2,1)', ['report', f.offering.id]), DENIED);
    await asUser(db, 2, ADMIN);
    for (let i = 0; i < 30; i += 1) await rpc(db, 'learning_export_log($1,$2,1)', ['report', f.offering.id]);
    await assert.rejects(rpc(db, 'learning_export_log($1,$2,1)', ['report', f.offering.id]), { code: 'PT429' });
    await db.exec('reset role');
    const row = (await db.query<any>(`select actor_id,details as metadata from private.audit_events where action='learning.results_exported' limit 1`)).rows[0];
    assert.equal(row.actor_id, userId(2)); assert.equal(row.metadata.kind, 'report'); assert.equal(row.metadata.offering_id, f.offering.id);
  } finally { await db.close(); }
  const route = readFileSync('src/app/admin/operations/[id]/report/route.ts', 'utf8');
  assert.match(route, /learning_export_log/);
});

test('tables, functions and sequences created later start closed to visitors and signed-in users', async () => {
  const FIRST = readdirSync('supabase/migrations').filter((name) => name.endsWith('.sql')).sort()[0];
  // Supabase opens every new object in public by default; reproduce that before the first migration.
  const db = await createDatabase({ beforeMigration: async (target, file) => {
    if (file === FIRST) await target.exec(`alter default privileges for role postgres in schema public grant all on tables to anon,authenticated,service_role;
      alter default privileges for role postgres in schema public grant all on functions to anon,authenticated,service_role;
      alter default privileges for role postgres in schema public grant all on sequences to anon,authenticated,service_role;`);
  } });
  try {
    await db.exec(`create table public.probe_payments(id bigint generated always as identity primary key, amount bigint);
      create sequence public.probe_sequence; create function public.probe_function() returns int language sql as 'select 1';`);
    for (const role of ['anon', 'authenticated']) {
      const { rows: [r] } = await db.query<any>(`select has_table_privilege($1,'public.probe_payments','select,insert,update,delete,truncate') t,
        has_sequence_privilege($1,'public.probe_sequence','usage,select,update') s, has_function_privilege($1,'public.probe_function()','execute') f`, [role]);
      assert.deepEqual(r, { t: false, s: false, f: false }, role);
    }
  } finally { await db.close(); }
});

test('no table is writable directly by visitors or signed-in users, and every table has row level security', async () => {
  const db = await createDatabase();
  try {
    const { rows } = await db.query<any>(`select n.nspname||'.'||c.relname name from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private') and c.relkind in ('r','p') and (not c.relrowsecurity
        or has_table_privilege('anon',c.oid,'insert,update,delete,truncate') or has_table_privilege('authenticated',c.oid,'insert,update,delete,truncate')
        or has_any_column_privilege('anon',c.oid,'insert,update') or has_any_column_privilege('authenticated',c.oid,'insert,update'))`);
    assert.deepEqual(rows, []);
    const open = await db.query<any>(`select p.oid::regprocedure::text name from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','private') and p.prosecdef and (p.proconfig is null or not exists(select 1 from unnest(p.proconfig) c where c like 'search_path=%'))`);
    assert.deepEqual(open.rows, [], 'definer functions without a fixed search_path');
  } finally { await db.close(); }
});

test('edge functions, which hold the service key, pin the exact library version used by the site', () => {
  const version = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages['node_modules/@supabase/supabase-js'].version;
  for (const name of ['admin-users', 'send-notifications']) {
    const imports = [...readFileSync(`supabase/functions/${name}/index.ts`, 'utf8').matchAll(/from ['"]((?:npm|jsr|https):[^'"]+)['"]/g)].map((m) => m[1]);
    assert.ok(imports.length > 0, name);
    for (const source of imports) assert.equal(source, `npm:@supabase/supabase-js@${version}`, name);
  }
});
