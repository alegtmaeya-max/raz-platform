import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asUser } from './helpers/database';

const GOOD = 'https://zoom.us/j/123456789?pwd=abc';
async function moveSession(f: any, startOffsetMinutes: number, lengthMinutes: number) {
  await f.db.exec('reset role');
  await f.db.query(`update private.training_sessions set starts_at=now()+make_interval(mins=>$1),ends_at=now()+make_interval(mins=>$1+$2) where id=$3`, [startOffsetMinutes, lengthMinutes, f.session.id]);
}
const linkFor = async (f: any) => (await rpc<any[]>(f.db, 'session_meeting_links($1)', [f.offering.id])).find(r => r.session_id === f.session.id);

test('only approved https providers are accepted and an empty value removes the link', async () => {
  const f = await productFixture();
  try {
    await f.enroll(); await asUser(f.db, 3, { aal: 'aal2' });
    for (const link of ['http://zoom.us/j/1', 'https://evil.example/j/1', 'https://zoom.us.evil.example/j/1', 'https://zoom.us@evil.example/j/1',
      'https://evilzoom.us/j/1', 'https://zoom.us', 'https://zoom.us/', 'https://zoom.us/j/1 2', 'javascript:alert(1)', 'https://meet.google.com\\@evil.example/x']) {
      await assert.rejects(rpc(f.db, 'session_meeting_save($1,$2)', [f.session.id, link]), { code: '22023' }, link);
    }
    for (const link of [GOOD, 'https://us02web.zoom.us/j/1', 'https://teams.microsoft.com/l/meetup-join/abc', 'https://meet.google.com/abc-defg-hij']) {
      await rpc(f.db, 'session_meeting_save($1,$2)', [f.session.id, link]);
      assert.equal((await linkFor(f)).url, link);
    }
    await rpc(f.db, 'session_meeting_save($1,$2)', [f.session.id, '  ']);
    assert.equal((await linkFor(f)).has_link, false);
    await f.db.exec('reset role');
    const audit = (await f.db.query<any>(`select action,details::text as d from private.audit_events where action like 'learning.meeting_link_%' order by created_at`)).rows;
    assert.ok(audit.length >= 2); assert.equal(audit.some(a => a.d.includes('zoom')), false, 'audit never stores the link');
  } finally { await f.db.close(); }
});

test('learners see the link only from 30 minutes before the start until the end; staff always; strangers never', async () => {
  const f = await productFixture();
  try {
    await f.enroll(); await asUser(f.db, 3, { aal: 'aal2' });
    await rpc(f.db, 'session_meeting_save($1,$2)', [f.session.id, GOOD]);
    // Session far in the future: the learner knows a link exists but gets no URL.
    await asUser(f.db, 4);
    let row = await linkFor(f);
    assert.equal(row.has_link, true); assert.equal(row.url, null);
    const workspace = await rpc<any>(f.db, 'learning_workspace($1,true)', [f.offering.id]);
    assert.equal(JSON.stringify(workspace).includes('zoom.us'), false, 'workspace payload never carries the link');
    await moveSession(f, 45, 60); await asUser(f.db, 4);
    assert.equal((await linkFor(f)).url, null, '45 minutes before: still hidden');
    await moveSession(f, 20, 60); await asUser(f.db, 4);
    assert.equal((await linkFor(f)).url, GOOD, '20 minutes before: visible');
    await moveSession(f, -30, 60); await asUser(f.db, 4);
    assert.equal((await linkFor(f)).url, GOOD, 'during the session: visible');
    await moveSession(f, -120, 60); await asUser(f.db, 4);
    assert.equal((await linkFor(f)).url, null, 'after the end: hidden');
    await asUser(f.db, 3, { aal: 'aal2' });
    assert.equal((await linkFor(f)).url, GOOD, 'assigned trainer always sees it');
    await asUser(f.db, 5);
    await assert.rejects(rpc(f.db, 'session_meeting_links($1)', [f.offering.id]), { code: '42501' });
    await asUser(f.db, 4);
    await assert.rejects(rpc(f.db, 'session_meeting_save($1,$2)', [f.session.id, GOOD]), { code: '42501' }, 'learners cannot set links');
    await f.db.exec('reset role'); await f.db.exec('set role anon');
    await assert.rejects(f.db.query(`select public.session_meeting_links($1)`, [f.offering.id]), { code: '42501' });
    await f.db.exec('reset role'); await f.db.exec('set role authenticated');
    await assert.rejects(f.db.query(`select * from private.session_meeting_links`), { code: '42501' }, 'table is not readable directly');
  } finally { await f.db.close(); }
});
