import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { asAnon, asUser, createDatabase, createUser, makeTrainer, sessionId, userId } from './helpers/database';

type Row = { id: string; version: number; status?: string; [key: string]: unknown };
type Audit = { actor_id: string; session_id: string; action: string; reason: string; created_at: Date; details: Record<string, unknown> };
const setupReason = 'Approved isolated permission fixture';
async function rpc<T = Row>(db: PGlite, expression: string, args: unknown[] = []): Promise<T> {
  return (await db.query<{ value: T }>(`select public.${expression} as value`, args)).rows[0].value;
}
const save = (db: PGlite, entity: string, payload: object, version = 0) =>
  rpc(db, 'training_save(entity=>$1,payload=>$2,expected_version=>$3)', [entity, JSON.stringify(payload), version]);
const transition = (db: PGlite, entity: string, row: Row, status: string) =>
  rpc(db, 'training_transition(entity=>$1,entity_id=>$2,expected_version=>$3,new_status=>$4)', [entity, row.id, row.version, status]);
const assign = (db: PGlite, offering: Row, trainer: Row, enabled = true) =>
  rpc(db, 'training_assign_trainer(offering_id=>$1,trainer_id=>$2,enabled=>$3,expected_version=>$4)', [offering.id, trainer.id, enabled, offering.version]);
const publish = (db: PGlite, offering: Row, course: Row) =>
  rpc(db, 'training_publish_offering(offering_id=>$1,expected_version=>$2,expected_course_version=>$3)', [offering.id, offering.version, course.version]);
async function workspace(db: PGlite) { return rpc<{ courses: Row[]; offerings: Row[] }>(db, 'training_workspace()'); }
async function audit(db: PGlite) {
  await db.exec('reset role;');
  const rows = (await db.query<Audit>("select actor_id,session_id,action,reason,created_at,details from private.audit_events where action like 'training.%' order by created_at,id")).rows;
  await asUser(db, 2, { aal: 'aal2' });
  return rows;
}
async function setup(db: PGlite) {
  for (const n of [1, 2, 3]) await createUser(db, n, { mfa: true });
  await db.query('select private.bootstrap_first_admin($1,$2)', [userId(1), setupReason]);
  await asUser(db, 1, { aal: 'aal2' });
  await db.query('select public.admin_set_role($1,$2,true,$3)', [userId(2), 'training_admin', setupReason]);
  await asUser(db, 2, { aal: 'aal2' });
}
async function fixture() { const db = await createDatabase(); await setup(db); return db; }
const courseData = (categoryId: string) => ({ slug: 'professional-training', title: 'Professional training', summary: 'Complete isolated training course details.', outcomes: ['Practice the skill'], audience: 'Professionals', prerequisites: '', category_id: categoryId });
const offeringData = (courseId: string) => ({
  course_id: courseId, starts_at: '2099-03-10T09:00:00Z', ends_at: '2099-03-10T13:00:00Z',
  registration_opens_at: '2099-03-01T00:00:00Z', registration_closes_at: '2099-03-09T23:00:00Z',
  delivery_mode: 'in_person', location: 'Makkah training hall', price_halalas: 12500, capacity: 20,
  attendance_threshold_bps: 8000, completion_requirements: 'Attend at least 80 percent.',
});
async function drafts(db: PGlite, complete = true) {
  const category = await save(db, 'category', { name: 'Professional skills', slug: 'professional', description: '', active: true });
  const trainer = await makeTrainer(db, 11, { display_name: 'External fixture trainer' });
  const course = await save(db, 'course', courseData(category.id));
  let offering = await save(db, 'offering', offeringData(course.id));
  if (complete) {
    await save(db, 'session', { offering_id: offering.id, title: 'Morning session', starts_at: '2099-03-10T09:00:00Z', ends_at: '2099-03-10T11:00:00Z', active: true });
    offering = (await workspace(db)).offerings.find((row) => row.id === offering.id)!;
    offering = await assign(db, offering, trainer);
  }
  return { category, trainer, course, offering };
}

test('training omits reasons across create, update, status and assignment while recording one real-actor event per mutation', async () => {
  const db = await fixture();
  try {
    const data = await drafts(db);
    const updated = await save(db, 'course', { id: data.course.id, ...courseData(data.category.id), title: 'Updated training course' }, data.course.version);
    await transition(db, 'course', updated, 'published');
    const assigned = await assign(db, data.offering, data.trainer, false);
    assert.equal(assigned.version, data.offering.version + 1);
    const logs = await audit(db);
    // The trainer profile is created by the role grant (audited as a role event), not by training_save.
    assert.equal(logs.length, 8);
    for (const event of logs) {
      assert.equal(event.actor_id, userId(2));
      assert.equal(event.session_id, sessionId(2));
      assert.match(event.reason, /^سجل تلقائي: /);
      assert.ok(event.created_at);
      assert.equal(typeof event.details.previous_version, 'number');
      assert.equal(typeof event.details.version, 'number');
      assert.ok(event.details.entity_id || event.details.offering_id);
    }
    assert.equal(logs.filter((event) => event.action === 'training.course.update').length, 1);
    assert.equal(logs.find((event) => event.action === 'training.course.update')?.details.entity_id, data.course.id);
    assert.equal(logs.find((event) => event.action === 'training.course.transition')?.details.status, 'published');
    assert.equal(logs.filter((event) => event.action === 'training.trainer.assign').length, 2);
  } finally { await db.close(); }
});

test('training accepts null and blank reasons, preserves explicit legacy reasons, and refuses over-long security-action reasons', async () => {
  const db = await fixture();
  try {
    for (const [index, reason] of [null, '', '   ', 'Legacy approved catalog adjustment'].entries()) {
      await rpc(db, 'training_save($1,$2,0,$3)', ['category', JSON.stringify({ name: `Category ${index}`, slug: `category-${index}`, active: true }), reason]);
    }
    const logs = await audit(db);
    assert.equal(logs.length, 4);
    assert.equal(logs.filter((event) => event.reason.startsWith('سجل تلقائي: ')).length, 3);
    assert.equal(logs.filter((event) => event.reason === 'Legacy approved catalog adjustment').length, 1);
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(db.query('select public.admin_set_account_status($1,false,$2)', [userId(3), 'x'.repeat(501)]), /reason/i); // since 11أ a blank reason is accepted for security actions too; only an over-long one is refused
    await db.exec('reset role;');
    const wrappers = (await db.query<{ proname: string; pronargdefaults: number; prosecdef: boolean; anonymous: boolean }>(`
      select p.proname,p.pronargdefaults,p.prosecdef,has_function_privilege('anon',p.oid,'execute') as anonymous
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in ('training_save','training_transition','training_assign_trainer','training_publish_offering')
    `)).rows;
    assert.equal(wrappers.length, 4);
    for (const wrapper of wrappers) {
      assert.equal(wrapper.prosecdef, false);
      assert.equal(wrapper.anonymous, false);
      assert.equal(wrapper.pronargdefaults, wrapper.proname === 'training_publish_offering' ? 0 : 1);
    }
  } finally { await db.close(); }
});

test('automatic reasons and one-step publishing do not bypass real staff roles or revoked sessions', async () => {
  const db = await fixture();
  try {
    const data = await drafts(db);
    const count = (await audit(db)).length;
    for (const n of [3]) {
      await asUser(db, n, { aal: 'aal2', metadata: { role: 'training_admin' } });
      await assert.rejects(save(db, 'category', { name: 'Denied', slug: 'denied' }), /Training administration access denied/);
      await assert.rejects(publish(db, data.offering, data.course), /Training administration access denied/);
      await assert.rejects(assign(db, data.offering, data.trainer), /Training administration access denied/);
    }
    // A password-only (aal1) training admin is authorized since 2026-11-15; a revoked password session is not.
    await asUser(db, 2);
    await db.query('select public.revoke_current_session()');
    await assert.rejects(save(db, 'category', { name: 'Denied', slug: 'denied' }), /Training administration access denied/);
    await assert.rejects(publish(db, data.offering, data.course), /Training administration access denied/);
    await asAnon(db);
    await assert.rejects(save(db, 'category', { name: 'Denied', slug: 'denied' }), /permission denied/);
    await assert.rejects(publish(db, data.offering, data.course), /permission denied/);
    assert.equal((await audit(db)).length, count);
  } finally { await db.close(); }
});

test('one-step publishing checks both versions and rolls back the parent publication and all events on incomplete offering', async () => {
  const db = await fixture();
  try {
    const data = await drafts(db, false);
    const count = (await audit(db)).length;
    await assert.rejects(publish(db, data.offering, { ...data.course, version: 999 }), /changed; reload/);
    await assert.rejects(publish(db, { ...data.offering, version: 999 }, data.course), /changed; reload/);
    await assert.rejects(publish(db, data.offering, data.course), /assigned trainer/);
    let records = await workspace(db);
    assert.equal(records.courses[0].status, 'draft');
    assert.equal(records.courses[0].version, data.course.version);
    assert.equal(records.offerings[0].status, 'draft');
    assert.equal(records.offerings[0].version, data.offering.version);
    assert.equal((await audit(db)).length, count);
    const archivedOffering = await transition(db, 'offering', data.offering, 'archived');
    const archived = await transition(db, 'course', data.course, 'archived');
    await assert.rejects(publish(db, archivedOffering, archived), /Archived course/);
    records = await workspace(db);
    assert.equal(records.courses[0].status, 'archived');
    assert.equal(records.offerings[0].status, 'archived');
  } finally { await db.close(); }
});

test('one-step publishing creates one event per real state change and leaves an already-published parent unchanged', async () => {
  const db = await fixture();
  try {
    const data = await drafts(db);
    const initialCount = (await audit(db)).length;
    const published = await publish(db, data.offering, data.course);
    const records = await workspace(db);
    const course = records.courses.find((row) => row.id === data.course.id)!;
    assert.equal(course.status, 'published');
    assert.equal(course.version, data.course.version + 1);
    assert.equal(published.status, 'published');
    assert.equal(published.version, data.offering.version + 1);
    assert.equal((await audit(db)).length, initialCount + 2);
    const closed = await transition(db, 'offering', published, 'closed');
    const before = (await audit(db)).length;
    const reopened = await publish(db, closed, course);
    assert.equal(reopened.status, 'published');
    assert.equal((await workspace(db)).courses[0].version, course.version);
    const logs = await audit(db);
    assert.equal(logs.length, before + 1);
    assert.equal(logs.filter((event) => event.action === 'training.course.transition').length, 1);
    await assert.rejects(publish(db, reopened, course), /Invalid status transition/);
    assert.equal((await audit(db)).length, logs.length);
  } finally { await db.close(); }
});

test('automatic training audit remains mandatory: audit failure rolls back writes and combined publication', async () => {
  const db = await fixture();
  try {
    const data = await drafts(db);
    const count = (await audit(db)).length;
    await db.exec('reset role;');
    await db.exec(`
      create function private.reject_fixture_training_audit() returns trigger language plpgsql as $$
      begin
        if new.action in ('training.category.create','training.offering.transition') then
          raise exception 'Isolated audit failure';
        end if;
        return new;
      end; $$;
      create trigger reject_fixture_training_audit before insert on private.audit_events
        for each row execute function private.reject_fixture_training_audit();
    `);
    await asUser(db, 2, { aal: 'aal2' });
    await assert.rejects(save(db, 'category', { name: 'Rollback category', slug: 'rollback-category' }), /Isolated audit failure/);
    await assert.rejects(publish(db, data.offering, data.course), /Isolated audit failure/);
    assert.equal((await audit(db)).length, count);
    const records = await workspace(db);
    assert.equal(records.courses[0].status, 'draft');
    assert.equal(records.courses[0].version, data.course.version);
    assert.equal(records.offerings[0].status, 'draft');
    assert.equal(records.offerings[0].version, data.offering.version);
    await db.exec('reset role;');
    assert.equal((await db.query("select id from private.training_categories where slug='rollback-category'")).rows.length, 0);
  } finally { await db.close(); }
});

test('training workflow migration preserves existing course data and append-only history byte-for-byte', async () => {
  // cover_path and faq are columns added later (12b-1, 12b-3), so it is not part of what this earlier migration must preserve.
  let before = '';
  const snapshot = async (db: PGlite) => JSON.stringify((await db.query<{ value: object }>(`
    select jsonb_build_object(
      'courses',(select jsonb_agg((to_jsonb(c) - 'cover_path' - 'faq') order by c.id) from public.courses c),
      'offerings',(select jsonb_agg(to_jsonb(o) order by o.id) from public.offerings o),
      'terms',(select jsonb_agg(to_jsonb(t) order by t.id) from private.offering_terms_versions t),
      'audit',(select jsonb_agg(to_jsonb(a) order by a.id) from private.audit_events a)
    ) as value
  `)).rows[0].value);
  const db = await createDatabase({ beforeMigration: async (database, filename) => {
    if (!filename.endsWith('_training_audit_defaults.sql')) return;
    await setup(database);
    // This executes on the previous version, where a reason is still required.
    const category = await rpc(database, 'training_save($1,$2,0,$3)', ['category', JSON.stringify({ name: 'Original category', slug: 'original' }), setupReason]);
    const course = await rpc(database, 'training_save($1,$2,0,$3)', ['course', JSON.stringify(courseData(category.id)), setupReason]);
    await rpc(database, 'training_save($1,$2,0,$3)', ['offering', JSON.stringify(offeringData(course.id)), setupReason]);
    await database.exec('reset role;');
    before = await snapshot(database);
  } });
  try {
    assert.ok(before);
    assert.equal(await snapshot(db), before);
  } finally { await db.close(); }
});


test('training audit stores allowlisted field names and operational before/after values without free-text content', async () => {
  const db = await fixture();
  try {
    const data = await drafts(db, false);
    await save(db, 'course', {
      id: data.course.id,
      ...courseData(data.category.id),
      title: 'Updated audit title',
      summary: 'Sensitive free-text summary must not be copied to audit details.',
    }, data.course.version);
    await save(db, 'offering', {
      id: data.offering.id,
      ...offeringData(data.course.id),
      capacity: 25,
    }, data.offering.version);
    const logs = await audit(db);
    const course = logs.find((event) => event.action === 'training.course.update');
    const offering = logs.find((event) => event.action === 'training.offering.update');
    assert.deepEqual(course?.details.changed_fields, ['summary', 'title']);
    assert.deepEqual(course?.details.changes, {});
    assert.deepEqual(offering?.details.changed_fields, ['capacity']);
    assert.deepEqual(offering?.details.changes, { capacity: { before: 20, after: 25 } });
    assert.doesNotMatch(JSON.stringify(course?.details), /Updated audit title|Sensitive free-text summary/);
  } finally { await db.close(); }
});

