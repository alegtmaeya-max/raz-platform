import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asUser } from './helpers/database';

const save = (db: any, over: Record<string, string | number> = {}) => rpc<any>(db, 'organization_save($1,$2,$3,$4,$5,$6,$7,$8)',
  [over.name ?? 'مركز راز للتدريب', over.tagline ?? '', over.email ?? 'info@example.test', over.phone ?? '+966 12 000 0000', over.address ?? 'مكة المكرمة', over.hours ?? 'الأحد إلى الخميس', over.version ?? 1, over.reason ?? 'تحديث بيانات الجهة']);

test('anyone can read the public organization details; only administrators change them, with versioning and audit', async () => {
  const f = await productFixture();
  try {
    await f.db.exec('reset role'); await f.db.exec('set role anon');
    const first = (await f.db.query<any>(`select public.organization_public() as v`)).rows[0].v;
    assert.equal(first.name, 'مركز راز للتدريب'); assert.equal(first.version, 1); assert.equal(first.support_email, '');
    await asUser(f.db, 4);
    await assert.rejects(save(f.db), { code: '42501' }, 'learners cannot change settings');
    await asUser(f.db, 1, { aal: 'aal2' });
    const saved = await save(f.db);
    assert.equal(saved.version, 2); assert.equal(saved.support_email, 'info@example.test');
    await assert.rejects(save(f.db, { version: 1 }), { code: '40001' }, 'stale version');
    assert.equal((await save(f.db, { version: 2 })).version, 2, 'no change keeps the version');
    for (const bad of <Record<string, string | number>[]>[{ email: 'not-an-email' }, { email: 'a@b' }, { phone: 'call me' }, { name: ' ' }, { reason: 'x'.repeat(501) }, { address: 'x'.repeat(301) }])
      await assert.rejects(save(f.db, { version: 2, ...bad }), (e: any) => ['22023', '23514'].includes(e.code), JSON.stringify(bad));
    await f.db.exec('reset role');
    const audit = (await f.db.query<any>(`select details::text d from private.audit_events where action='organization.settings_saved'`)).rows;
    assert.equal(audit.length, 1); assert.ok(audit[0].d.includes('support_email')); assert.equal(audit[0].d.includes('info@example.test'), false, 'audit stores field names only');
    await f.db.exec('set role authenticated');
    await assert.rejects(f.db.query(`select * from private.organization_settings`), { code: '42501' });
  } finally { await f.db.close(); }
});
