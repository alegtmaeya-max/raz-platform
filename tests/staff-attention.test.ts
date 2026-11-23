import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asAnon, asUser } from './helpers/database';

test('staff attention summarises ungraded work and sessions for editors only, without learner text', async () => {
  const f = await productFixture();
  const { db } = f;
  try {
    await f.enroll();
    await asUser(db, 3, { aal: 'aal2' });
    const assignment = randomUUID();
    await rpc(db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [assignment, f.offering.id, 'Text assignment', 'Explain the approach in your own words.', '2020-01-01', '2099-01-01', 2, 100, 70]);
    await asUser(db, 4);
    await rpc(db, 'assignment_write($1,$2,$3,0,true)', [assignment, randomUUID(), 'Private learner answer']);

    for (const [n, label] of [[2, 'training admin'], [3, 'assigned trainer']] as const) {
      await asUser(db, n, { aal: 'aal2' });
      const summary = await rpc(db, 'staff_attention()');
      assert.equal(summary.grading.length, 1, label);
      assert.equal(summary.grading[0].pending, 1, label);
      assert.equal(summary.grading[0].offering_id, f.offering.id, label);
      assert.equal(JSON.stringify(summary).includes('Private learner answer'), false, label);
      assert.equal(JSON.stringify(summary).includes('Test learner'), false, label);
      assert.equal(summary.support, null, label);
      assert.deepEqual(summary.certificates, [], label);
    }

    // The fixture's session is in 2099, so it is outside the seven-day window.
    await asUser(db, 2, { aal: 'aal2' });
    assert.deepEqual((await rpc(db, 'staff_attention()')).sessions, []);

    await asUser(db, 4);
    await assert.rejects(rpc(db, 'staff_attention()'), { code: '42501' });
    await asAnon(db);
    await assert.rejects(rpc(db, 'staff_attention()'), { code: '42501' });

    await db.exec('reset role');
    const wrapper = (await db.query<{ prosecdef: boolean; anonymous: boolean }>(`select p.prosecdef,has_function_privilege('anon',p.oid,'execute') as anonymous
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='staff_attention'`)).rows;
    assert.deepEqual(wrapper, [{ prosecdef: false, anonymous: false }]);
  } finally { await db.close(); }
});
