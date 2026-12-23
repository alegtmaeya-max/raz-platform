import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asAnon, asUser, userId } from './helpers/database';

const BODY = '### 1. من نحن\nمركز راز للتدريب هو الجهة المسؤولة عن بياناتك الشخصية في هذه المنصة.';
const save = (db: any, kind: string, body: string, revision: number, title = 'سياسة الخصوصية', reason = 'تحديث النص') =>
  rpc<any>(db, 'legal_save_draft($1,$2,$3,$4,$5)', [kind, title, body, revision, reason]);
const publish = (db: any, kind: string, revision: number, reason = 'اعتماد النص') => rpc<any>(db, 'legal_publish($1,$2,$3)', [kind, revision, reason]);
const code = (expected: string) => (error: any) => { assert.equal(error.code, expected, error.message); return true; };

test('only administrators save and publish; the public sees nothing until a version is published', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 3, { aal: 'aal2' });
    await assert.rejects(save(f.db, 'privacy', BODY, 0), code('42501'));
    await assert.rejects(rpc(f.db, 'legal_admin_overview()'), code('42501'));
    await asUser(f.db, 4);
    await assert.rejects(save(f.db, 'privacy', BODY, 0), code('42501'));
    await asAnon(f.db);
    await assert.rejects(save(f.db, 'privacy', BODY, 0));
    assert.equal(await rpc(f.db, "legal_public('privacy')"), null);
    assert.deepEqual(await rpc(f.db, 'legal_current()'), { privacy: null, terms: null, refund: null });
    // A draft is invisible to the public and to learners.
    await asUser(f.db, 2, { aal: 'aal2' });
    const draft = await save(f.db, 'privacy', BODY, 0);
    assert.equal(draft.draft.revision, 1); assert.equal(draft.latest, null);
    await asAnon(f.db);
    assert.equal(await rpc(f.db, "legal_public('privacy')"), null);
    await assert.rejects(f.db.query(`select * from private.legal_documents`));
  } finally { await f.db.close(); }
});

test('saving takes an optional reason, rejects stale revisions and records an audit event', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 2, { aal: 'aal2' });
    await assert.rejects(save(f.db, 'privacy', BODY, 0, 'سياسة الخصوصية', 'x'.repeat(501)), code('22023'));
    await assert.rejects(save(f.db, 'cookies', BODY, 0), code('22023'));
    const first = await save(f.db, 'privacy', BODY, 0);
    await assert.rejects(save(f.db, 'privacy', BODY + ' تعديل', 0), code('40001'));
    const second = await save(f.db, 'privacy', BODY + ' تعديل', first.draft.revision);
    assert.equal(second.draft.revision, 2);
    assert.equal((await save(f.db, 'privacy', BODY + ' تعديل', 2)).draft.revision, 2, 'unchanged text does not create a revision');
    await f.db.exec('reset role');
    const audit = await f.db.query<any>(`select count(*)::int n from private.audit_events where action='legal.draft_saved'`);
    assert.equal(audit.rows[0].n, 2);
  } finally { await f.db.close(); }
});

test('publishing is refused while square brackets remain, then numbers versions and keeps history immutable', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 2, { aal: 'aal2' });
    const draft = await save(f.db, 'privacy', BODY + '\nللتواصل: [بريد الخصوصية]', 0);
    await assert.rejects(publish(f.db, 'privacy', draft.draft.revision), (e: any) => { assert.match(e.message, /Placeholders remain/); return true; });
    await assert.rejects(save(f.db, 'privacy', BODY, 1, 'سياسة [الخصوصية]').then(d => publish(f.db, 'privacy', d.draft.revision)), /Placeholders remain/);
    let next = await save(f.db, 'privacy', BODY, (await rpc<any>(f.db, 'legal_admin_overview()')).privacy.draft.revision);
    await assert.rejects(publish(f.db, 'privacy', next.draft.revision + 5), code('40001'));
    next = await publish(f.db, 'privacy', next.draft.revision);
    assert.equal(next.latest.version, 1); assert.equal(next.draft, null);
    await asAnon(f.db);
    const pub = await rpc<any>(f.db, "legal_public('privacy')");
    assert.equal(pub.version, 1); assert.equal(pub.body, BODY); assert.ok(pub.published_at);
    assert.equal((await rpc<any>(f.db, 'legal_current()')).privacy.id, pub.id);
    // Version 2 supersedes without touching version 1.
    await asUser(f.db, 2, { aal: 'aal2' });
    const v2draft = await save(f.db, 'privacy', BODY + '\nفقرة جديدة.', 0);
    await assert.rejects(publish(f.db, 'privacy', 99), code('40001'));
    const v2 = await publish(f.db, 'privacy', v2draft.draft.revision);
    assert.equal(v2.latest.version, 2); assert.deepEqual(v2.history.map((h: any) => h.version), [2, 1]);
    assert.equal((await rpc<any>(f.db, 'legal_admin_version($1,$2)', ['privacy', 1])).body, BODY);
    const same = await save(f.db, 'privacy', BODY + '\nفقرة جديدة.', 0);
    await assert.rejects(publish(f.db, 'privacy', same.draft.revision), /No changes to publish/);
    // Published rows cannot be changed or deleted, even by the owner role.
    await f.db.exec('reset role');
    await assert.rejects(f.db.exec(`update private.legal_documents set body='x' || body where status='published'`), /immutable/);
    await assert.rejects(f.db.exec(`delete from private.legal_documents where status='published'`), /append-only/);
    await assert.rejects(f.db.exec(`truncate private.legal_documents cascade`), /append-only/);
    await f.db.exec('reset role');
    const audit = await f.db.query<any>(`select details->>'version' v from private.audit_events where action='legal.published' order by created_at`);
    assert.deepEqual(audit.rows.map(r => r.v), ['1', '2']);
  } finally { await f.db.close(); }
});

test('terms are managed independently and an unpublished draft never becomes current', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 1, { aal: 'aal2' });
    const draft = await save(f.db, 'terms', BODY, 0, 'الشروط والأحكام');
    await publish(f.db, 'terms', draft.draft.revision);
    const privacy = await save(f.db, 'privacy', BODY, 0);
    const current = await rpc<any>(f.db, 'legal_current()');
    assert.equal(current.terms.version, 1); assert.equal(current.privacy, null);
    assert.ok(privacy.draft.id);
  } finally { await f.db.close(); }
});

test('sign-up records only published documents of the right type; bad metadata never blocks the account', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 2, { aal: 'aal2' });
    const p = await publish(f.db, 'privacy', (await save(f.db, 'privacy', BODY, 0)).draft.revision);
    const t = await publish(f.db, 'terms', (await save(f.db, 'terms', BODY, 0, 'الشروط والأحكام')).draft.revision);
    const pendingDraft = await save(f.db, 'privacy', BODY + ' مسودة جديدة', 0);
    await f.db.exec('reset role');
    const create = (n: number, meta: object) => f.db.query(`insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,now(),$3)`,
      [userId(50 + n), `signup${n}@example.test`, JSON.stringify(meta)]);
    await create(1, { accepted_legal_privacy: p.latest.id, accepted_legal_terms: t.latest.id });
    await create(2, { accepted_legal_privacy: pendingDraft.draft.id, accepted_legal_terms: p.latest.id });
    await create(3, { accepted_legal_privacy: 'not-a-uuid', accepted_legal_terms: 12 });
    await create(4, {});
    const rows = (await f.db.query<any>(`select user_id,document_id,source from private.legal_acceptances order by user_id,document_id`)).rows;
    assert.deepEqual(rows.map(r => r.user_id), [userId(51), userId(51)]);
    assert.deepEqual(rows.map(r => r.document_id).sort(), [p.latest.id, t.latest.id].sort());
    assert.equal((await f.db.query<any>(`select count(*)::int n from public.profiles where id in ($1,$2,$3,$4)`, [51, 52, 53, 54].map(userId))).rows[0].n, 4);
    await assert.rejects(f.db.exec(`update private.legal_acceptances set source='signup'`), /append-only/);
    await assert.rejects(f.db.exec(`delete from private.legal_acceptances`), /append-only/);
  } finally { await f.db.close(); }
});

test('enrollment records the accepted versions and refuses a stale or missing legal review', async () => {
  const f = await productFixture();
  try {
    const args = (privacy: string | null, terms: string | null) => [f.offering.id, f.context.terms_id, f.context.policy.id, 'Test learner', privacy, terms];
    const enroll = (privacy: string | null, terms: string | null) => rpc<string>(f.db, 'registration_enroll_free($1,$2,$3,$4,true,$5,$6)', args(privacy, terms));
    await asUser(f.db, 2, { aal: 'aal2' });
    const p1 = await publish(f.db, 'privacy', (await save(f.db, 'privacy', BODY, 0)).draft.revision);
    const t1 = await publish(f.db, 'terms', (await save(f.db, 'terms', BODY, 0, 'الشروط والأحكام')).draft.revision);
    await asUser(f.db, 4);
    const context = await rpc<any>(f.db, 'registration_context($1)', [f.offering.id]);
    assert.equal(context.legal.privacy.version, 1); assert.equal(context.legal.terms.id, t1.latest.id);
    assert.equal(context.legal.privacy.body, undefined, 'the context carries ids and numbers, not the text');
    // Calling without the versions that are now published is a stale review.
    await assert.rejects(enroll(null, null), code('40001'));
    // A newer privacy version published after the page was rendered also forces a new review.
    await asUser(f.db, 2, { aal: 'aal2' });
    await publish(f.db, 'privacy', (await save(f.db, 'privacy', BODY + ' نسخة ثانية', 0)).draft.revision);
    await asUser(f.db, 4);
    await assert.rejects(enroll(p1.latest.id, t1.latest.id), code('40001'));
    const fresh = await rpc<any>(f.db, 'registration_context($1)', [f.offering.id]);
    const enrollment = await enroll(fresh.legal.privacy.id, fresh.legal.terms.id);
    await f.db.exec('reset role');
    const consent = (await f.db.query<any>(`select privacy_document_id,terms_document_id from private.registration_consents where enrollment_id=$1`, [enrollment])).rows[0];
    assert.equal(consent.privacy_document_id, fresh.legal.privacy.id); assert.equal(consent.terms_document_id, t1.latest.id);
  } finally { await f.db.close(); }
});

test('registration cannot be enabled while its policy still has square brackets', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 2, { aal: 'aal2' });
    const settings = await rpc<any>(f.db, 'registration_settings_read()');
    const body = 'يلزم حضور [75]٪ على الأقل من مدة الدورة للحصول على الشهادة.';
    await assert.rejects(rpc(f.db, 'registration_configure($1,$2,true,$3,$4)', ['سياسة التسجيل', body, settings.version, 'تفعيل']), /Placeholders remain/);
    const draft = await rpc<any>(f.db, 'registration_configure($1,$2,false,$3,$4)', ['سياسة التسجيل', body, settings.version, 'حفظ كمسودة']);
    assert.equal(draft.enabled, false);
    assert.equal(draft.policy.body, body);
  } finally { await f.db.close(); }
});

test('the qa/dev seed creates drafts only: nothing public, registration stays off, brackets block publishing, rerun changes nothing', async () => {
  const { readFileSync } = await import('node:fs');
  const seed = readFileSync(new URL('../supabase/ops/legal-drafts-seed.sql', import.meta.url), 'utf8');
  const f = await productFixture();
  try {
    await f.db.exec('reset role');
    await assert.rejects(f.db.exec(seed), /raz\.legal_seed/);
    const before = (await f.db.query<any>(`select version,enabled,policy_id from private.registration_settings`)).rows[0];
    await f.db.exec(`select set_config('raz.legal_seed','non-production',false)`);
    await f.db.exec(seed);
    await f.db.exec(seed);
    const docs = (await f.db.query<any>(`select doc_type,status,revision,(body ~ '[\\[\\]]') as has_brackets from private.legal_documents order by doc_type`)).rows;
    assert.deepEqual(docs, [{ doc_type: 'privacy', status: 'draft', revision: 1, has_brackets: true }, { doc_type: 'terms', status: 'draft', revision: 1, has_brackets: true }]);
    const after = (await f.db.query<any>(`select version,enabled,policy_id from private.registration_settings`)).rows[0];
    assert.deepEqual(after, before, 'an existing registration policy and its enabled state are never touched');
    await asAnon(f.db);
    assert.deepEqual(await rpc(f.db, 'legal_current()'), { privacy: null, terms: null, refund: null });
    await asUser(f.db, 2, { aal: 'aal2' });
    const overview = await rpc<any>(f.db, 'legal_admin_overview()');
    await assert.rejects(publish(f.db, 'privacy', overview.privacy.draft.revision), /Placeholders remain/);
    await assert.rejects(publish(f.db, 'terms', overview.terms.draft.revision), /Placeholders remain/);
  } finally { await f.db.close(); }
});

test('on a database with no registration policy the seed adds the policy with registration still disabled', async () => {
  const { readFileSync } = await import('node:fs');
  const { createDatabase, createUser } = await import('./helpers/database');
  const seed = readFileSync(new URL('../supabase/ops/legal-drafts-seed.sql', import.meta.url), 'utf8');
  const db = await createDatabase();
  try {
    await createUser(db, 1, { verified: true, mfa: true });
    await db.exec('reset role');
    await db.query(`insert into private.staff_role_grants(user_id,role_name,grant_reason) values($1,'system_admin','test admin')`, [userId(1)]);
    await db.exec(`select set_config('raz.legal_seed','non-production',false)`);
    await db.exec(seed);
    const row = (await db.query<any>(`select s.enabled,s.version,p.title,p.created_by from private.registration_settings s join private.registration_policies p on p.id=s.policy_id`)).rows[0];
    assert.equal(row.enabled, false); assert.equal(row.title, 'سياسة التسجيل'); assert.equal(row.created_by, userId(1)); assert.equal(row.version, 2);
    assert.equal((await db.query<any>(`select count(*)::int n from private.legal_documents where status='draft'`)).rows[0].n, 2);
  } finally { await db.close(); }
});
