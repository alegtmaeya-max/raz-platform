// Payment readiness (2026-12-23): refund policy, business identifiers, and account closure requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asAnon, asUser, createUser, userId } from './helpers/database';
import { parseLegalCurrent } from '../src/lib/legal/documents-data';
import { businessLines, parseOrganization } from '../src/lib/organization-data';

const BODY = '### 1. الإلغاء\nيمكنك طلب إلغاء التسجيل من صفحة المساعدة خلال المدة النظامية.';
const code = (expected: string) => (error: any) => { assert.equal(error.code, expected, error.message); return true; };
const staff = { aal: 'aal2' } as const;

test('refund policy: drafted and published like the other legal texts, invisible until published', async () => {
  const f = await productFixture();
  try {
    await asUser(f.db, 4);
    await assert.rejects(rpc(f.db, 'legal_save_draft($1,$2,$3,$4)', ['refund', 'سياسة الاسترجاع', BODY, 0]), code('42501'));
    await asUser(f.db, 2, staff);
    const draft = await rpc<any>(f.db, 'legal_save_draft($1,$2,$3,$4)', ['refund', 'سياسة الاسترجاع', BODY, 0]);
    await asAnon(f.db);
    assert.equal(await rpc(f.db, "legal_public('refund')"), null);
    assert.equal((await rpc<any>(f.db, 'legal_current()')).refund, null);
    await asUser(f.db, 2, staff);
    assert.equal((await rpc<any>(f.db, 'legal_admin_overview()')).refund.draft.title, 'سياسة الاسترجاع');
    await rpc(f.db, 'legal_publish($1,$2)', ['refund', draft.draft.revision]);
    await asAnon(f.db);
    assert.equal((await rpc<any>(f.db, "legal_public('refund')")).body, BODY);
    assert.equal(parseLegalCurrent(await rpc(f.db, 'legal_current()'))?.refund?.version, 1);
  } finally { await f.db.close(); }
});

test('business identifiers: public, saved only with settings permission, digits checked, audited by field name', async () => {
  const f = await productFixture();
  const save = (cr = '1010101010', vat = '300000000000003', licence = 'ت-123/45', version = 1) =>
    rpc<any>(f.db, 'organization_business_save($1,$2,$3,$4)', [cr, vat, licence, version]);
  try {
    await asUser(f.db, 4);
    await assert.rejects(save(), code('42501'));
    await asAnon(f.db);
    await assert.rejects(save(), code('42501'));
    const before = await rpc<any>(f.db, 'organization_public()');
    assert.deepEqual([before.commercial_register, before.tax_number, before.training_license], ['', '', '']);
    await asUser(f.db, 1, staff);
    const saved = await save();
    assert.equal(saved.version, 2);
    assert.equal(saved.commercial_register, '1010101010');
    await assert.rejects(save('1010101010', '', '', 1), code('40001'));
    assert.equal((await save('1010101010', '300000000000003', 'ت-123/45', 2)).version, 2, 'no change keeps the version');
    for (const [cr, vat, licence] of [['١٠١٠', '', ''], ['abc', '', ''], ['', '1'.repeat(21), ''], ['', '', 'x'.repeat(61)]])
      await assert.rejects(save(cr, vat, licence, 2), (e: any) => ['22023', '23514'].includes(e.code), `${cr}|${vat}|${licence.length}`);
    await rpc(f.db, 'organization_save($1,$2,$3,$4,$5,$6,$7)', ['مركز راز للتدريب', '', 'info@example.test', '', '', '', 2]);
    assert.equal((await rpc<any>(f.db, 'organization_public()')).tax_number, '300000000000003', 'the contact form keeps the identifiers');
    await f.db.exec('reset role');
    const audit = (await f.db.query<{ d: string }>(`select details::text d from private.audit_events where action='organization.settings_saved' order by created_at`)).rows;
    assert.ok(audit[0].d.includes('commercial_register'));
    assert.equal(audit[0].d.includes('1010101010'), false, 'audit stores field names only');
  } finally { await f.db.close(); }
});

test('footer lines show only the identifiers that were entered, and older payloads still parse', () => {
  const old = { name: 'مركز', tagline: '', support_email: '', phone: '', address: '', working_hours: '', version: 1 };
  const parsed = parseOrganization(old);
  assert.ok(parsed);
  assert.deepEqual(businessLines(parsed), []);
  assert.deepEqual(businessLines({ ...parsed, commercial_register: '1010101010', training_license: ' 55 ' }),
    [{ label: 'السجل التجاري', value: '1010101010' }, { label: 'ترخيص التدريب', value: '55' }]);
});

test('account closure request: one per learner, listed for administrators, never blocks deleting a clean account', async () => {
  const f = await productFixture();
  const request = (note: string) => rpc<any>(f.db, 'account_closure_request($1)', [note]);
  try {
    await f.db.exec('reset role');
    await createUser(f.db, 40);
    await asAnon(f.db);
    await assert.rejects(request(''), code('42501'));
    await asUser(f.db, 40);
    assert.equal(await rpc(f.db, 'account_closure_status()'), null);
    await assert.rejects(request('x'.repeat(501)), code('22023'));
    const first = await request('لم أعد أحتاجه');
    assert.ok(first.requested_at);
    assert.equal((await request('مرة أخرى')).requested_at, first.requested_at, 'one request per account');
    await assert.rejects(rpc(f.db, 'account_closure_list()'), code('42501'));
    await asUser(f.db, 3, staff);
    await assert.rejects(request(''), code('42501'), 'staff and trainer accounts are managed by administrators');
    await asUser(f.db, 1, staff);
    const list = await rpc<any[]>(f.db, 'account_closure_list()');
    assert.deepEqual(list.map((row) => [row.user_id, row.note]), [[userId(40), 'لم أعد أحتاجه']]);
    assert.equal((await rpc<any>(f.db, 'admin_user_delete_preview($1)', [userId(40)])).action, 'delete');
    await asUser(f.db, 40);
    await rpc(f.db, 'account_closure_withdraw()');
    assert.equal(await rpc(f.db, 'account_closure_status()'), null);
  } finally { await f.db.close(); }
});

test('account closure request: leaves the list once the account is archived, and goes with a deleted account', async () => {
  const f = await productFixture();
  try {
    await f.db.exec('reset role');
    await createUser(f.db, 41);
    await createUser(f.db, 42);
    for (const n of [41, 42]) { await asUser(f.db, n); await rpc(f.db, 'account_closure_request($1)', ['']); }
    await asUser(f.db, 1, staff);
    await rpc(f.db, 'admin_user_archive($1)', [userId(41)]);
    assert.deepEqual((await rpc<any[]>(f.db, 'account_closure_list()')).map((row) => row.user_id), [userId(42)]);
    await rpc(f.db, 'admin_user_delete_prepare($1)', [userId(42)]);
    await rpc(f.db, 'admin_user_delete_data($1)', [userId(42)]);
    await f.db.exec('reset role');
    const left = await f.db.query<{ user_id: string }>('select user_id from private.account_closure_requests');
    assert.deepEqual(left.rows.map((row) => row.user_id), [userId(41)]);
  } finally { await f.db.close(); }
});
