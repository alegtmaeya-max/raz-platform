// Package 13: closing items before launch (terms text in 0–9, legacy catalog retired).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createDatabase } from './helpers/database';

const md5 = (text: string) => createHash('md5').update(text).digest('hex');
const migration = readFileSync(new URL('../supabase/migrations/20261222090000_package_13.sql', import.meta.url), 'utf8');
const EASTERN = /[\u0660-\u0669\u066A\u066B\u06F0-\u06F9]/;

test('completion_terms_text: the replaced body is the one live on dev (md5 proof), and the migration rewrites no stored terms', async () => {
  let before: { md5: string; text: string; terms: string } | null = null;
  const db = await createDatabase({ beforeMigration: async (d, file) => {
    if (!file.startsWith('20261222090000')) return;
    const row = (await d.query<{ md5: string; text: string }>(
      "select md5(prosrc) as md5, private.completion_terms_text(8000) as text from pg_proc where oid='private.completion_terms_text(integer)'::regprocedure")).rows[0];
    const terms = (await d.query<{ h: string | null }>('select md5(coalesce(string_agg(id::text||terms::text, \'|\' order by id), \'\')) as h from private.offering_terms_versions')).rows[0].h ?? '';
    before = { ...row, terms };
  } });
  try {
    assert.ok(before, 'the hook ran just before package 13');
    const b = before as unknown as { md5: string; text: string; terms: string };
    // md5 of prosrc read from the live dev project (yyksxbfzjhmkdejnpgeq) on 2026-12-21, before this package.
    assert.equal(b.md5, '11e86c794f15a6e9fd1eb9ef97bd01f3');
    assert.equal(b.text, 'حضور ٨٠٪ من مدة الجلسات على الأقل');
    const terms = (await db.query<{ h: string | null }>('select md5(coalesce(string_agg(id::text||terms::text, \'|\' order by id), \'\')) as h from private.offering_terms_versions')).rows[0].h ?? '';
    assert.equal(terms, b.terms, 'offering_terms_versions is untouched');
    assert.doesNotMatch(migration, /offering_terms_versions\s*(set|values)|update\s+private\.offering_terms_versions|insert\s+into\s+private\.offering_terms_versions/i);
  } finally { await db.close(); }
});

test('completion_terms_text emits 0–9, «%» and «.» only: no U+0660–U+0669, U+066A or U+066B', async () => {
  const db = await createDatabase();
  try {
    const one = async (bps: number) => (await db.query<{ t: string }>('select private.completion_terms_text($1) as t', [bps])).rows[0].t;
    assert.equal(await one(8000), 'حضور 80% من مدة الجلسات على الأقل');
    assert.equal(await one(7550), 'حضور 75.5% من مدة الجلسات على الأقل');
    assert.equal(await one(10000), 'حضور 100% من مدة الجلسات على الأقل');
    assert.equal(await one(0), 'حضور 0% من مدة الجلسات على الأقل');
    const all = (await db.query<{ t: string }>('select string_agg(private.completion_terms_text(b), \'|\') as t from generate_series(0,10000,7) b')).rows[0].t;
    assert.doesNotMatch(all, EASTERN);
    const config = (await db.query<{ config: string[]; anon: boolean; auth: boolean }>(
      "select proconfig as config, has_function_privilege('anon',oid,'execute') as anon, has_function_privilege('authenticated',oid,'execute') as auth from pg_proc where oid='private.completion_terms_text(integer)'::regprocedure")).rows[0];
    assert.deepEqual(config.config, ['search_path=""']);
    assert.equal(config.anon, false); assert.equal(config.auth, false);
  } finally { await db.close(); }
});

test('the legacy unbounded catalog RPC no longer exists; the bounded readers remain', async () => {
  const db = await createDatabase();
  try {
    const names = (await db.query<{ name: string }>(
      "select n.nspname||'.'||p.proname as name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname in ('training_catalog','training_catalog_page','training_public_course') order by 1")).rows.map(r => r.name);
    assert.deepEqual(names, ['private.training_catalog_page', 'private.training_public_course', 'public.training_catalog_page', 'public.training_public_course']);
  } finally { await db.close(); }
});

// Package 13 security review: every function callable by a signed-in user, called by one with no role and no data.
// Only the self-scoped and public readers below may answer; everything else must refuse. A new function that answers
// fails this test until it is reviewed and added here on purpose.
const ANSWERS_A_PLAIN_USER = new Set([
  'about_doc_public_one', 'about_docs_public', 'access_context', 'account_password_changed', 'certificate_mine', 'certificate_verify', 'file_list', 'learner_dashboard',
  'legal_current', 'legal_public', 'meets_attendance', 'my_course_interests', 'my_enrollment_count', 'offering_viewer_state', 'organization_public',
  'profile_read', 'registration_context', 'revoke_current_session', 'training_my_enrollments',
]);
test('security: definer functions pin search_path, anon reaches only the public readers, and a plain user is refused staff functions', async () => {
  const db = await createDatabase();
  try {
    const { createUser, asUser } = await import('./helpers/database');
    const rows = (await db.query<{ schema: string; name: string; definer: boolean; config: string[] | null; anon: boolean; auth: boolean; trigger: boolean; types: string[] }>(`
      select n.nspname as schema, p.proname as name, p.prosecdef as definer, p.proconfig as config, p.prorettype='trigger'::regtype as trigger,
        has_function_privilege('anon',p.oid,'execute') as anon, has_function_privilege('authenticated',p.oid,'execute') as auth,
        array(select format_type(t,null) from unnest(p.proargtypes) t) as types
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f' order by 1,2`)).rows;
    // Every definer pins search_path=''; the only other setting allowed is the trainers report's plan_cache_mode (see the migration).
    const pinned = (r: { config: string[] | null }) => (r.config ?? []).includes('search_path=""')
      && (r.config ?? []).every(item => item === 'search_path=""' || item === 'plan_cache_mode=force_custom_plan');
    assert.deepEqual(rows.filter(r => r.definer && !pinned(r)).map(r => `${r.schema}.${r.name}`), []);
    assert.deepEqual(rows.filter(r => r.schema === 'public' && JSON.stringify(r.config) !== '["search_path=\\"\\""]').map(r => r.name), []);
    assert.deepEqual(rows.filter(r => r.schema === 'public' && r.anon).map(r => r.name).sort(),
      ['about_doc_public_one', 'about_docs_public', 'certificate_verify', 'legal_current', 'legal_public', 'organization_public', 'training_catalog_browse', 'training_catalog_page', 'training_course_extras', 'training_course_page_extras', 'training_public_course']);
    await createUser(db, 50);
    await asUser(db, 50);
    const answered: string[] = [];
    for (const f of rows.filter(r => r.schema === 'public' && r.auth && !r.trigger)) {
      await db.exec('begin');
      try { await db.query(`select public.${f.name}(${f.types.map(t => `null::${t}`).join(',')})`); answered.push(f.name); } catch { /* refused */ }
      await db.exec('rollback');
    }
    assert.deepEqual(answered.filter(n => !ANSWERS_A_PLAIN_USER.has(n)), [], 'a staff function answered a user with no role');
    assert.ok(answered.length >= 10, 'the probe really called functions');
  } finally { await db.close(); }
});

test('security: anon executes only the private bodies of the public readers, and every export is audited and rate limited (PT429)', async () => {
  const db = await createDatabase();
  try {
    const anon = await db.query<{ name: string }>(`select p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='private' and has_function_privilege('anon', p.oid, 'EXECUTE') order by 1`);
    // Only the definer bodies of the public readers (the About-file reader is also used by the storage policy) (their invoker wrappers need EXECUTE); no trigger function, no writer.
    assert.deepEqual(anon.rows.map((r) => r.name.replace(/\(.*$/, '')), ['private.about_doc_public_one', 'private.about_doc_readable', 'private.about_docs_public', 'private.certificate_verify', 'private.legal_current', 'private.legal_public',
      'private.organization_public', 'private.training_catalog_browse', 'private.training_catalog_page', 'private.training_course_extras', 'private.training_course_page_extras', 'private.training_public_course']);
    const exports = await db.query<{ name: string; limited: boolean; audited: boolean }>(`select p.proname as name, p.prosrc ~ 'PT429' as limited,
      p.prosrc ~ '(write_audit|audit_events)' as audited from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='private' and p.proname ~ 'export' and p.proname !~ '_cap$' order by 1`);
    assert.ok(exports.rows.length >= 9, 'all export functions are listed');
    for (const row of exports.rows) assert.ok(row.limited && row.audited, `${row.name} is audited and rate limited`);
    const index = await db.query("select 1 from pg_indexes where schemaname='private' and indexname='audit_events_actor_action_created_idx'");
    assert.equal(index.rows.length, 1);
    // The trainers report is always planned with its actual dates (a generic plan took 1.8 s at launch scale).
    const config = await db.query<{ config: string[] }>("select proconfig as config from pg_proc where oid='private.trainers_report(date,date,uuid,boolean)'::regprocedure");
    assert.deepEqual([...config.rows[0].config].sort(), ['plan_cache_mode=force_custom_plan', 'search_path=""']);
  } finally { await db.close(); }
});

test('from zero: every migration applies to an empty database and leaves configuration only, no demo data', async () => {
  const db = await createDatabase();
  try {
    const rows = await db.query<{ t: string; n: number }>(`select t, n from (select n.nspname||'.'||c.relname as t,
      (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::int as n
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','private')) x where n>0 order by t`);
    assert.deepEqual(rows.rows.map((r) => r.t), ['private.organization_settings', 'private.permission_catalog', 'private.registration_settings',
      'private.role_permissions', 'private.roles']);
    const org = (await db.query<{ phone: string; email: string; address: string }>('select phone, support_email as email, address from private.organization_settings')).rows[0];
    assert.deepEqual(org, { phone: '', email: '', address: '' }, 'no placeholder contact data ships with the schema');
    assert.equal((await db.query<{ n: number }>('select count(*)::int as n from auth.users')).rows[0].n, 0);
  } finally { await db.close(); }
});
