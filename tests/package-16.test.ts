import assert from 'node:assert/strict';
import test from 'node:test';
import { asUser } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

type Fixture = Awaited<ReturnType<typeof productFixture>>;
const LINK = 'https://zoom.us/j/123456789';
const SESSION_LINK = 'https://meet.google.com/abc-defg-hij';
const payload = (f: Fixture, extra: object = {}) => ({ course_id: f.course.id, starts_at: '2099-04-10T09:00:00Z', ends_at: '2099-04-10T13:00:00Z', registration_opens_at: '2020-01-01T00:00:00Z',
  registration_closes_at: '2099-04-09T23:00:00Z', delivery_mode: 'online', location: '', price_halalas: 0, capacity: 5, attendance_threshold_bps: 8000, completion_requirements: 'Attend the required sessions.', ...extra });
const create = (f: Fixture, body: object, link: string | null = null, trainer: string | null = null) =>
  rpc(f.db, 'training_create_offering($1,$2,$3)', [JSON.stringify(body), link, trainer]);
const offeringCount = async (f: Fixture) => { await f.db.exec('reset role'); return Number((await f.db.query<{ n: string }>('select count(*) n from public.offerings')).rows[0].n); };
const audit = async (f: Fixture, action: string) => { await f.db.exec('reset role'); return (await f.db.query<{ details: Record<string, any> }>('select details from private.audit_events where action=$1', [action])).rows; };

test('creating an offering saves its link and trainer in one call, each with its own audit entry', async () => {
  const f = await productFixture();
  await asUser(f.db, 2, { aal: 'aal2' });
  const made = await create(f, payload(f), LINK, f.trainer.id);
  assert.equal(await rpc(f.db, 'offering_meeting_get($1)', [made.id]), LINK);
  await f.db.exec('reset role');
  const assigned = await f.db.query('select 1 from private.training_assignments where offering_id=$1 and trainer_id=$2 and active', [made.id, f.trainer.id]);
  assert.equal(assigned.rows.length, 1);
  assert.equal((await audit(f, 'training.offering.meeting_link_saved')).length, 1);
  assert.equal((await audit(f, 'training.trainer.assign')).filter(a => a.details.offering_id === made.id).length, 1);
});

test('a bad link or a link on an in-person offering changes nothing', async () => {
  const f = await productFixture();
  await asUser(f.db, 2, { aal: 'aal2' });
  const before = await offeringCount(f);
  await asUser(f.db, 2, { aal: 'aal2' });
  await assert.rejects(create(f, payload(f), 'http://zoom.us/j/1'), { code: '22023' });
  await asUser(f.db, 2, { aal: 'aal2' });
  await assert.rejects(create(f, payload(f, { delivery_mode: 'in_person', location: 'Makkah' }), LINK), { code: '23514' });
  assert.equal(await offeringCount(f), before);
});

test('a failing trainer step rolls the new offering back', async () => {
  const f = await productFixture();
  await asUser(f.db, 2, { aal: 'aal2' });
  const before = await offeringCount(f);
  await asUser(f.db, 2, { aal: 'aal2' });
  await assert.rejects(create(f, payload(f), LINK, '00000000-0000-4000-8000-000000000999'), { code: '22023' });
  assert.equal(await offeringCount(f), before);
  assert.equal((await audit(f, 'training.offering.meeting_link_saved')).length, 0);
});

test('publishing an online offering needs the offering link or a link on every active session', async () => {
  const f = await productFixture();
  await asUser(f.db, 2, { aal: 'aal2' });
  const made = await create(f, payload(f), null, f.trainer.id);
  const session = await rpc(f.db, 'training_save($1,$2,0)', ['session', JSON.stringify({ offering_id: made.id, title: 'Linked later', starts_at: '2099-04-10T09:00:00Z', ends_at: '2099-04-10T11:00:00Z', active: true })]);
  const current = async () => (await rpc(f.db, 'training_workspace()')).offerings.find((o: { id: string }) => o.id === made.id);
  const publish = async () => { const o = await current(); return rpc(f.db, 'training_publish_offering($1,$2,$3)', [made.id, o.version, f.course.version + 0]); };
  const course = (await rpc(f.db, 'training_workspace()')).courses.find((c: { id: string }) => c.id === f.course.id);
  const attempt = async () => { const o = await current(); return rpc(f.db, 'training_publish_offering($1,$2,$3)', [made.id, o.version, course.version]); };
  void publish;
  await assert.rejects(attempt(), { code: '23514', message: /Online offering requires a meeting link/ });
  await rpc(f.db, 'session_meeting_save($1,$2)', [session.id, SESSION_LINK]);
  assert.equal((await attempt()).status, 'published');
});

test('an offering link serves every session that has none, and a session link wins', async () => {
  const f = await productFixture();
  await asUser(f.db, 2, { aal: 'aal2' });
  const made = await create(f, payload(f), LINK, f.trainer.id);
  const first = await rpc(f.db, 'training_save($1,$2,0)', ['session', JSON.stringify({ offering_id: made.id, title: 'One', starts_at: '2099-04-10T09:00:00Z', ends_at: '2099-04-10T10:00:00Z', active: true })]);
  const second = await rpc(f.db, 'training_save($1,$2,0)', ['session', JSON.stringify({ offering_id: made.id, title: 'Two', starts_at: '2099-04-10T10:30:00Z', ends_at: '2099-04-10T11:30:00Z', active: true })]);
  await rpc(f.db, 'session_meeting_save($1,$2)', [second.id, SESSION_LINK]);
  const links = await rpc(f.db, 'session_meeting_links($1)', [made.id]);
  const byId = Object.fromEntries(links.map((l: { session_id: string; url: string; has_link: boolean }) => [l.session_id, l]));
  assert.equal(byId[first.id].url, LINK);
  assert.equal(byId[second.id].url, SESSION_LINK);
  assert.ok(links.every((l: { has_link: boolean }) => l.has_link));
});

test('only training managers can create offerings or read and change the link', async () => {
  const f = await productFixture();
  await asUser(f.db, 2, { aal: 'aal2' });
  const made = await create(f, payload(f), LINK);
  await asUser(f.db, 3, { aal: 'aal2' });
  await assert.rejects(create(f, payload(f), LINK), { code: '42501' });
  await asUser(f.db, 3, { aal: 'aal2' });
  await assert.rejects(rpc(f.db, 'offering_meeting_get($1)', [made.id]), { code: '42501' });
  await asUser(f.db, 4);
  await assert.rejects(rpc(f.db, 'offering_meeting_save($1,$2)', [made.id, '']), { code: '42501' });
});

test('clearing the link removes it and is audited', async () => {
  const f = await productFixture();
  await asUser(f.db, 2, { aal: 'aal2' });
  const made = await create(f, payload(f), LINK);
  await rpc(f.db, 'offering_meeting_save($1,$2)', [made.id, '']);
  assert.equal(await rpc(f.db, 'offering_meeting_get($1)', [made.id]), null);
  assert.equal((await audit(f, 'training.offering.meeting_link_removed')).length, 1);
});
