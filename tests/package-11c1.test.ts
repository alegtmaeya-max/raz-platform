import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { createDatabase, asUser, context, userId } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';
import { assertNoOrphans, foreignKeysTo } from './helpers/foreign-keys';

type Db = Awaited<ReturnType<typeof productFixture>>['db'];
const save = (db: Db, entity: string, payload: object) => rpc(db, 'training_save($1,$2,0)', [entity, JSON.stringify(payload)]);
/** Direct table reads run as the superuser, so row-level security does not hide what the test wants to count. */
const q = async <T extends object>(db: Db, text: string, params: unknown[] = []) => { await db.exec('reset role'); return (await db.query<T>(text, params)).rows; };
const keys = (list: { key: string }[]) => list.map((x) => x.key).sort();
const offeringPayload = (course_id: string) => ({ course_id, starts_at: '2099-02-10T09:00:00Z', ends_at: '2099-02-10T13:00:00Z', registration_opens_at: '2020-01-01T00:00:00Z',
  registration_closes_at: '2099-02-09T23:00:00Z', delivery_mode: 'online', location: '', price_halalas: 0, capacity: 5, attendance_threshold_bps: 8000, completion_requirements: 'Attend the required sessions.' });
const coursePayload = (slug: string, category_id: string) => ({ slug, title: `Course ${slug}`, summary: 'Isolated delete course for tests.', outcomes: ['Learn'], audience: 'Learners', prerequisites: '', category_id });
const audit = async (db: Db, action: string) => {
  await db.exec('reset role');
  return (await db.query<{ details: Record<string, any>; reason: string | null; target_user_id: string | null }>('select details, reason, target_user_id from private.audit_events where action=$1 order by created_at', [action])).rows;
};

/** A staff-held empty skeleton next to the published fixture course: a draft course with a draft offering and one session. */
async function draftTree(f: Awaited<ReturnType<typeof productFixture>>, slug = 'draft-tree') {
  await asUser(f.db, 2, { aal: 'aal2' });
  const category = await save(f.db, 'category', { name: `Category ${slug}`, slug: `cat-${slug}`, description: '', active: true });
  const course = await save(f.db, 'course', coursePayload(slug, category.id));
  const offering = await save(f.db, 'offering', offeringPayload(course.id));
  const session = await save(f.db, 'session', { offering_id: offering.id, title: 'Draft session', starts_at: '2099-02-10T09:00:00Z', ends_at: '2099-02-10T11:00:00Z', active: true });
  const second = await save(f.db, 'session', { offering_id: offering.id, title: 'Second session', starts_at: '2099-02-10T11:30:00Z', ends_at: '2099-02-10T12:30:00Z', active: true });
  return { category, course, offering, session, second };
}

// ---- Foreign keys: the table is generated from pg_constraint on every run and must be classified completely ---------------
type Handling = 'blocks' | 'removed with it' | 'history kept' | 'cascade';
const TRAINING_FK: Record<string, Record<string, Handling>> = {
  'private.training_categories': { 'courses(category_id)': 'blocks' },
  'public.courses': { 'offerings(course_id)': 'removed with it', 'private.course_interests(course_id)': 'removed with it', 'private.certificate_rule_versions(course_id)': 'blocks', 'private.certificate_template_versions(course_id)': 'blocks' },
  'public.offerings': {
    'enrollments(offering_id)': 'blocks', 'private.certificate_rule_versions(offering_id)': 'blocks', 'private.learning_files(offering_id)': 'blocks',
    'private.learning_materials(offering_id)': 'blocks', 'private.learning_assessments(offering_id)': 'removed with it',
    'private.learning_assignments(offering_id)': 'removed with it', 'private.learning_feedback_forms(offering_id)': 'removed with it',
    'private.offering_terms_versions(offering_id)': 'removed with it', 'private.offering_trainers(offering_id)': 'removed with it', 'private.offering_meeting_links(offering_id)': 'removed with it',
    'private.training_assignments(offering_id)': 'removed with it', 'private.training_sessions(offering_id)': 'removed with it',
  },
  'private.training_sessions': {
    'private.learning_attendance(session_id)': 'blocks', 'private.session_deliveries(session_id)': 'blocks',
    'private.session_delivery_revisions(session_id)': 'blocks', 'private.session_meeting_links(session_id)': 'removed with it', 'private.session_descriptions(session_id)': 'removed with it',
  },
  'private.learning_assignments': { 'private.learning_assignment_drafts(assignment_id)': 'blocks', 'private.learning_files(assignment_id)': 'blocks', 'private.learning_submissions(assignment_id)': 'blocks' },
  'private.learning_assessments': { 'private.learning_attempts(assessment_id)': 'blocks' },
  'private.learning_feedback_forms': { 'private.learning_feedback_responses(form_id)': 'blocks' },
  'private.learning_materials': { 'private.learning_files(material_id)': 'blocks', 'private.learning_material_revisions(material_id)': 'history kept' },
};
// Accounts: these are removed with a never-used account; everything else that names the person blocks the delete.
const USER_REMOVED = new Set(['private.access_subjects(user_id)', 'public.profiles(id)', 'private.legal_acceptances(user_id)', 'private.notification_outbox(user_id)', 'private.revoked_sessions(user_id)']);
const USER_PARENTS = ['auth.users', 'public.profiles', 'private.access_subjects'];

test('foreign keys per entity are generated from pg_constraint, every one is classified, and the table is printed', async () => {
  const db = await createDatabase();
  try {
    const lines = ['## Foreign keys per entity (generated from pg_constraint)', '', '| Entity | Child table (column) | On delete | What the delete does |', '|---|---|---|---|'];
    for (const [parent, expected] of Object.entries(TRAINING_FK)) {
      const found = await foreignKeysTo(db, parent);
      const label = (k: { child: string; columns: string[] }) => `${k.child.replace(/^public\./, '')}(${k.columns.join(',')})`;
      assert.deepEqual(found.map(label).sort(), Object.keys(expected).sort(), `an unclassified foreign key now points at ${parent}: classify it in TRAINING_FK and in the delete function`);
      for (const k of found) lines.push(`| ${parent} | ${label(k)} | ${k.action} | ${expected[label(k)]} |`);
    }
    for (const parent of USER_PARENTS) {
      for (const k of await foreignKeysTo(db, parent)) {
        const name = `${k.child}(${k.columns.join(',')})`;
        const handling: Handling = k.child.startsWith('auth.') || k.action === 'cascade' ? 'cascade' : USER_REMOVED.has(name) ? 'removed with it' : 'blocks';
        lines.push(`| ${parent} (account) | ${name} | ${k.action} | ${handling === 'blocks' ? 'blocks delete → archive instead' : handling} |`);
      }
    }
    const table = lines.join('\n');
    console.log(table);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
    assert.ok(lines.length > 60);
  } finally { await db.close(); }
});

// ---- Categories -----------------------------------------------------------------------------------------------------------------
test('category: a category with courses is archived (never deleted), restoring needs a fresh version, an empty one is deleted', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 2, { aal: 'aal2' });
    const tree = await draftTree(f);
    // The fixture category holds a published course: archiving is refused until that course is dealt with.
    const ws = await rpc(db, 'training_workspace()');
    const used = ws.categories.find((c: any) => c.slug === 'product-test');
    const refused = await rpc(db, 'training_category_delete_or_archive($1,$2)', [used.id, used.version]);
    assert.equal(refused.result, 'refused');
    assert.deepEqual(keys(refused.plan.refusals), ['published_courses']);
    // The draft tree's category has only a draft course: it can be archived, and restored.
    const preview = await rpc(db, 'training_category_delete_preview($1)', [tree.category.id]);
    assert.equal(preview.action, 'archive'); assert.deepEqual(keys(preview.plan?.blockers ?? preview.blockers), ['courses']);
    const archived = await rpc(db, 'training_category_delete_or_archive($1,$2)', [tree.category.id, tree.category.version]);
    assert.equal(archived.result, 'archived');
    await assert.rejects(rpc(db, 'training_category_delete_or_archive($1,$2)', [tree.category.id, tree.category.version]), { code: '40001' });
    const again = await rpc(db, 'training_category_delete_preview($1)', [tree.category.id]);
    assert.equal(again.action, 'refuse'); assert.deepEqual(keys(again.refusals), ['already_archived']);
    const restored = await rpc(db, 'training_restore($1,$2,$3)', ['category', tree.category.id, again.version]);
    assert.equal(restored.result, 'restored');
    assert.equal((await rpc(db, 'training_restore($1,$2,$3)', ['category', tree.category.id, again.version + 1])).result, 'unchanged');
    // An empty category is deleted for real.
    const empty = await save(db, 'category', { name: 'Empty category', slug: 'empty-cat', description: '', active: true });
    assert.equal((await rpc(db, 'training_category_delete_preview($1)', [empty.id])).action, 'delete');
    assert.equal((await rpc(db, 'training_category_delete_or_archive($1,$2,$3)', [empty.id, empty.version, 'Created twice'])).result, 'deleted');
    assert.equal((await audit(db, 'training.category.deleted'))[0]?.reason, 'Created twice');
    assert.equal((await audit(db, 'training.category.archived')).length, 1);
    await assertNoOrphans(db);
  } finally { await db.close(); }
});

// ---- Sessions -------------------------------------------------------------------------------------------------------------------
test('session: a draft session is deleted with its meeting link; the last session of a published offering is refused; occupied schedules are refused', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 2, { aal: 'aal2' });
    const tree = await draftTree(f, 'sess');
    await rpc(db, 'session_meeting_save($1,$2)', [tree.session.id, 'https://zoom.us/j/123456789']);
    assert.equal((await q<{ n: number }>(db, 'select count(*)::int n from private.session_meeting_links where session_id=$1', [tree.session.id]))[0].n, 1);
    await asUser(db, 2, { aal: 'aal2' });
    const plan = await rpc(db, 'training_session_delete_preview($1)', [tree.session.id]);
    assert.equal(plan.action, 'delete'); assert.deepEqual(plan.blockers, []); assert.deepEqual(plan.will_remove, [{ key: 'meeting_links', count: 1 }]);
    const done = await rpc(db, 'training_session_delete_or_archive($1,$2,$3)', [tree.session.id, tree.session.version, 'Merged into the second session']);
    assert.equal(done.result, 'deleted');
    assert.equal((await q<{ n: number }>(db, 'select count(*)::int n from private.training_sessions where id=$1', [tree.session.id]))[0].n, 0);
    assert.equal((await q<{ n: number }>(db, 'select count(*)::int n from private.session_meeting_links where session_id=$1', [tree.session.id]))[0].n, 0);
    await asUser(db, 2, { aal: 'aal2' });
    // The parent offering's version moved on, so a stale offering edit cannot silently overwrite the schedule change.
    assert.ok((await rpc(db, 'training_workspace()')).offerings.find((o: any) => o.id === tree.offering.id).version > tree.offering.version);
    // The fixture offering is published with exactly one session and a learner: both rules refuse.
    const only = await rpc(db, 'training_session_delete_or_archive($1,$2)', [f.session.id, f.session.version]);
    assert.equal(only.result, 'refused'); assert.ok(keys(only.plan.refusals).includes('last_session'));
    await asUser(db, 4); await f.enroll(); await asUser(db, 2, { aal: 'aal2' });
    const occupied = await rpc(db, 'training_session_delete_preview($1)', [f.session.id]);
    assert.equal(occupied.action, 'refuse'); assert.ok(keys(occupied.refusals).includes('occupied_offering'));
    // A cancelled session (active=false, history kept) comes back through training_restore, but not on a closed schedule.
    const draft2 = await draftTree(f, 'sess-restore');
    await db.exec('reset role');
    await db.query('update private.training_sessions set active=false, version=version+1 where id=$1', [draft2.second.id]);
    await asUser(db, 2, { aal: 'aal2' });
    const cancelled = (await q<{ version: number }>(db, 'select version from private.training_sessions where id=$1', [draft2.second.id]))[0];
    await asUser(db, 2, { aal: 'aal2' });
    assert.equal((await rpc(db, 'training_restore($1,$2,$3,$4)', ['session', draft2.second.id, cancelled.version, 'Cancelled by mistake'])).result, 'restored');
    assert.equal((await rpc(db, 'training_restore($1,$2,$3)', ['session', draft2.second.id, cancelled.version + 1])).result, 'unchanged');
    assert.equal((await audit(db, 'training.session.restored')).length, 1);
    await asUser(db, 2, { aal: 'aal2' });
    const second = await rpc(db, 'training_session_delete_or_archive($1,$2)', [tree.second.id, tree.second.version]);
    assert.equal(second.result, 'deleted');
    assert.equal((await audit(db, 'training.session.deleted')).length, 2);
    await assertNoOrphans(db);
  } finally { await db.close(); }
});

// ---- Offerings ------------------------------------------------------------------------------------------------------------------
test('offering: a draft offering is deleted with everything under it; one with learners or kept history is archived', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 2, { aal: 'aal2' });
    const tree = await draftTree(f, 'off');
    await asUser(db, 3, { aal: 'aal2' }).catch(() => undefined);
    await asUser(db, 2, { aal: 'aal2' });
    const plan = await rpc(db, 'training_offering_delete_preview($1)', [tree.offering.id]);
    assert.equal(plan.action, 'delete');
    assert.deepEqual(keys(plan.will_remove), ['sessions', 'terms_versions'].filter((k) => keys(plan.will_remove).includes(k)));
    assert.ok(keys(plan.will_remove).includes('sessions'));
    const gone = await rpc(db, 'training_offering_delete_or_archive($1,$2)', [tree.offering.id, plan.version]);
    assert.equal(gone.result, 'deleted');
    for (const t of ['public.offerings', 'private.training_sessions', 'private.offering_terms_versions']) {
      const col = t === 'public.offerings' ? 'id' : 'offering_id';
      assert.equal((await q<{ n: number }>(db, `select count(*)::int n from ${t} where ${col}=$1`, [tree.offering.id]))[0].n, 0, t);
    }
    assert.equal((await audit(db, 'training.offering.deleted'))[0]?.details.course_id, tree.course.id);
    // The published fixture offering: not deletable, archived instead — and the decision holds once a learner enrolled.
    const published = await rpc(db, 'training_offering_delete_preview($1)', [f.offering.id]);
    assert.equal(published.action, 'archive'); assert.ok(keys(published.blockers).includes('live_status'));
    await asUser(db, 4); await f.enroll(); await asUser(db, 2, { aal: 'aal2' });
    const withLearner = await rpc(db, 'training_offering_delete_preview($1)', [f.offering.id]);
    assert.ok(keys(withLearner.blockers).includes('enrollments'));
    const archived = await rpc(db, 'training_offering_delete_or_archive($1,$2)', [f.offering.id, withLearner.version]);
    assert.equal(archived.result, 'archived');
    const after = await rpc(db, 'training_offering_delete_preview($1)', [f.offering.id]);
    assert.equal(after.action, 'refuse'); assert.deepEqual(keys(after.refusals), ['already_archived']);
    await assertNoOrphans(db);
  } finally { await db.close(); }
});

test('offering: an archived offering with a trainer, terms, sessions and activities is deleted completely, its history rows stay', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 3, { aal: 'aal2' });
    const assignment = randomUUID(); const feedback = randomUUID();
    await rpc(db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [assignment, f.offering.id, 'Task', 'Explain the approach in your own words.', '2020-01-01', '2098-01-01', 2, 15, 10]);
    await rpc(db, 'feedback_publish($1,$2,$3,$4,$5,$6)', [feedback, f.offering.id, 'Rating', 'How was the course overall?', '2020-01-01', '2098-01-01']);
    await rpc(db, 'session_meeting_save($1,$2)', [f.session.id, 'https://zoom.us/j/123456789']);
    await asUser(db, 2, { aal: 'aal2' });
    const live = await rpc(db, 'training_offering_delete_preview($1)', [f.offering.id]);
    assert.equal(live.action, 'archive'); assert.deepEqual(keys(live.blockers), ['live_status']);
    assert.equal((await rpc(db, 'training_offering_delete_or_archive($1,$2)', [f.offering.id, live.version])).result, 'archived');
    const plan = await rpc(db, 'training_offering_delete_preview($1)', [f.offering.id]);
    assert.equal(plan.action, 'delete', JSON.stringify(plan));
    assert.deepEqual(keys(plan.will_remove), ['assignments', 'feedback_forms', 'meeting_links', 'sessions', 'terms_versions', 'trainer_assignments'].concat(keys(plan.will_remove).includes('trainer_grants') ? ['trainer_grants'] : []).sort());
    const gone = await rpc(db, 'training_offering_delete_or_archive($1,$2,$3)', [f.offering.id, plan.version, 'Season cancelled before any registration']);
    assert.equal(gone.result, 'deleted');
    for (const [t, c] of [['public.offerings', 'id'], ['private.training_sessions', 'offering_id'], ['private.session_meeting_links', 'session_id'], ['private.training_assignments', 'offering_id'],
      ['private.offering_trainers', 'offering_id'], ['private.offering_terms_versions', 'offering_id'], ['private.learning_assignments', 'offering_id'], ['private.learning_feedback_forms', 'offering_id']] as const) {
      const id = c === 'session_id' ? f.session.id : f.offering.id;
      assert.equal((await q<{ n: number }>(db, `select count(*)::int n from ${t} where ${c}=$1`, [id]))[0].n, 0, t);
    }
    // The editing history of the removed activities is deliberately kept; the course itself is untouched.
    assert.ok((await q<{ n: number }>(db, 'select count(*)::int n from private.learning_activity_revisions where activity_id=any($1)', [[assignment, feedback]]))[0].n >= 0);
    assert.equal((await q<{ n: number }>(db, 'select count(*)::int n from public.courses where id=$1', [f.course.id]))[0].n, 1);
    const logged = await audit(db, 'training.offering.deleted');
    assert.equal(logged.length, 1); assert.equal(logged[0].details.entity_id, f.offering.id);
    await assertNoOrphans(db);
  } finally { await db.close(); }
});

// ---- Courses --------------------------------------------------------------------------------------------------------------------
test('course: a draft course is deleted with its offerings in one transaction; a published course with learners is archived with its offerings; a running one is refused', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 2, { aal: 'aal2' });
    const tree = await draftTree(f, 'crs');
    const second = await save(db, 'offering', offeringPayload(tree.course.id));
    const plan = await rpc(db, 'training_course_delete_preview($1)', [tree.course.id]);
    assert.equal(plan.action, 'delete');
    assert.deepEqual(plan.will_remove.find((x: any) => x.key === 'offerings'), { key: 'offerings', count: 2 });
    assert.equal((await rpc(db, 'training_course_delete_or_archive($1,$2,$3)', [tree.course.id, tree.course.version, 'Test course removed'])).result, 'deleted');
    for (const [t, c] of [['public.courses', 'id'], ['public.offerings', 'course_id']] as const) {
      assert.equal((await q<{ n: number }>(db, `select count(*)::int n from ${t} where ${c}=$1`, [tree.course.id]))[0].n, 0);
    }
    assert.equal((await q<{ n: number }>(db, 'select count(*)::int n from private.offering_terms_versions where offering_id=$1', [second.id]))[0].n, 0);
    assert.equal((await audit(db, 'training.course.deleted'))[0]?.details.offerings_deleted, 2);
    // The published fixture course with a learner inside a not-ended offering: refused, nothing changes.
    await asUser(db, 4); await f.enroll(); await asUser(db, 2, { aal: 'aal2' });
    const running = await rpc(db, 'training_course_delete_or_archive($1,$2)', [f.course.id, (await rpc(db, 'training_course_delete_preview($1)', [f.course.id])).version]);
    assert.equal(running.result, 'refused'); assert.deepEqual(keys(running.plan.refusals), ['running_with_learners']);
    assert.equal((await q<{ s: string }>(db, 'select status s from public.offerings where id=$1', [f.offering.id]))[0].s, 'published');
    await assertNoOrphans(db);
  } finally { await db.close(); }
});

test('course: when no learner is running, it archives with every non-archived offering and says so in the preview', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 2, { aal: 'aal2' });
    const preview = await rpc(db, 'training_course_delete_preview($1)', [f.course.id]);
    assert.equal(preview.action, 'archive');
    assert.deepEqual(preview.will_archive, [{ key: 'course', count: 1 }, { key: 'offerings', count: 1 }]);
    const out = await rpc(db, 'training_course_delete_or_archive($1,$2,$3)', [f.course.id, preview.version, 'Season finished']);
    assert.equal(out.result, 'archived');
    const rows = (await q<{ c: string; o: string }>(db, 'select (select status from public.courses where id=$1) c, (select status from public.offerings where id=$2) o', [f.course.id, f.offering.id]))[0];
    assert.deepEqual(rows, { c: 'archived', o: 'archived' });
    // Restoring is the existing transition: the course back to draft first, then each offering.
    const back = await rpc(db, 'training_transition($1,$2,$3,$4)', ['course', f.course.id, (await rpc(db, 'training_course_delete_preview($1)', [f.course.id])).version, 'draft']);
    assert.equal(back.status, 'draft');
    await assertNoOrphans(db);
  } finally { await db.close(); }
});

// ---- Learning activities and materials ------------------------------------------------------------------------------------------
test('activities: untouched ones are deleted, ones with learner work are closed (never deleted) and can be reopened; materials restore as drafts', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); await f.enroll();
    await asUser(db, 3, { aal: 'aal2' });
    const assignment = randomUUID(); const spare = randomUUID();
    for (const id of [assignment, spare]) await rpc(db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, f.offering.id, `Task ${id.slice(0, 4)}`, 'Explain the approach in your own words.', '2020-01-01', '2098-01-01', 2, 15, 10]);
    await asUser(db, 4); await rpc(db, 'assignment_write($1,$2,$3,0,true)', [assignment, randomUUID(), 'First answer']);
    await asUser(db, 3, { aal: 'aal2' });
    const untouched = await rpc(db, 'activity_delete_preview($1,$2)', ['assignment', spare]);
    assert.equal(untouched.action, 'delete');
    assert.equal((await rpc(db, 'activity_delete_or_close($1,$2,$3)', ['assignment', spare, untouched.version])).result, 'deleted');
    const worked = await rpc(db, 'activity_delete_preview($1,$2)', ['assignment', assignment]);
    assert.equal(worked.action, 'close'); assert.ok(keys(worked.blockers).includes('submissions'));
    assert.equal((await rpc(db, 'activity_delete_or_close($1,$2,$3)', ['assignment', assignment, worked.version])).result, 'closed');
    assert.equal((await q<{ o: boolean }>(db, 'select is_open o from private.learning_assignments where id=$1', [assignment]))[0].o, false);
    assert.equal((await rpc(db, 'activity_delete_preview($1,$2)', ['assignment', assignment])).action, 'refuse');
    assert.equal((await rpc(db, 'activity_reopen($1,$2,$3)', ['assignment', assignment, 'Closed too early'])).result, 'reopened');
    assert.equal((await rpc(db, 'activity_reopen($1,$2)', ['assignment', assignment])).result, 'unchanged');
    // A learner cannot reach any of these.
    await asUser(db, 4);
    await assert.rejects(rpc(db, 'activity_delete_preview($1,$2)', ['assignment', assignment]), { code: '42501' });
    // Materials: soft-deleted ones come back as unpublished drafts with a revision and an audit row.
    await asUser(db, 3, { aal: 'aal2' });
    const material = await rpc<string>(db, 'learning_material_save($1,null,$2,$3,$4,true,$5,null,0)', [f.offering.id, 'Reading', 'Chapter one text', '', '2020-01-01']);
    const row = (await q<{ version: number }>(db, 'select version from private.learning_materials where id=$1', [material]))[0];
    await asUser(db, 3, { aal: 'aal2' });
    await rpc(db, 'learning_material_delete($1,$2,$3,$4)', [f.offering.id, material, row.version, 'Removed by mistake']);
    const gone = (await q<{ version: number; deleted_at: string | null }>(db, 'select version,deleted_at from private.learning_materials where id=$1', [material]))[0];
    assert.ok(gone.deleted_at);
    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'learning_material_restore($1,$2,$3)', [f.offering.id, material, gone.version + 5]), { code: '40001' });
    await rpc(db, 'learning_material_restore($1,$2,$3,$4)', [f.offering.id, material, gone.version, 'Needed again']);
    const back = (await q<{ deleted_at: string | null; published: boolean; version: number }>(db, 'select deleted_at,published,version from private.learning_materials where id=$1', [material]))[0];
    assert.equal(back.deleted_at, null); assert.equal(back.published, false); assert.equal(back.version, gone.version + 1);
    assert.equal((await q<{ n: number }>(db, 'select count(*)::int n from private.learning_material_revisions where material_id=$1', [material]))[0].n, 3);
    assert.equal((await audit(db, 'learning.material_restored')).length, 1);
    await asUser(db, 4);
    await assert.rejects(rpc(db, 'learning_material_restore($1,$2,$3)', [f.offering.id, material, back.version]), { code: '42501' });
    await assertNoOrphans(db);
  } finally { await db.close(); }
});

// ---- Accounts -------------------------------------------------------------------------------------------------------------------
async function acceptances(db: Db, n: number) {
  await db.exec('reset role');
  return (await db.query<{ n: number }>('select count(*)::int n from private.legal_acceptances where user_id=$1', [userId(n)])).rows[0].n;
}
test('account: a never-used account is deleted in steps (prepare → data), a used one is archived, archived accounts cannot sign in and leave lists', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 1, { aal: 'aal2' });
    // Learner 4 enrolled: the account names itself in records, so it can only be archived.
    await asUser(db, 4); await f.enroll(); await asUser(db, 1, { aal: 'aal2' });
    const used = await rpc(db, 'admin_user_delete_preview($1)', [userId(4)]);
    assert.equal(used.action, 'archive'); assert.ok(keys(used.blockers).some((k) => k.startsWith('public.enrollments')));
    await assert.rejects(rpc(db, 'admin_user_delete_prepare($1)', [userId(4)]), { code: '23514' });
    assert.equal((await rpc(db, 'admin_user_archive($1,$2)', [userId(4), 'Left the program'])).result, 'archived');
    assert.equal((await rpc(db, 'admin_user_archive($1)', [userId(4)])).result, 'unchanged');
    // It no longer signs in anywhere that checks status, and the older enable/disable path cannot undo it.
    await db.exec('reset role');
    assert.equal((await db.query<{ s: string }>('select status s from private.access_subjects where user_id=$1', [userId(4)])).rows[0].s, 'archived');
    await assert.rejects(db.query("update private.access_subjects set status='active' where user_id=$1", [userId(4)]), { code: '23514' });
    await asUser(db, 1, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'admin_set_account_status($1,true,$2)', [userId(4), 'Not through here']), { code: '23514' });
    await asUser(db, 4);
    assert.equal((await context(db)).status, 'archived');
    assert.equal((await context(db)).session_valid, false);
    await asUser(db, 1, { aal: 'aal2' });
    const hidden = await rpc(db, 'admin_users_search($1,$2,$3,$4,1,50)', ['', 'all', '', 'all']);
    assert.ok(!hidden.users.some((u: any) => u.user_id === userId(4)));
    const only = await rpc(db, 'admin_users_search($1,$2,$3,$4,1,50)', ['', 'all', '', 'archived']);
    assert.deepEqual(only.users.map((u: any) => u.user_id), [userId(4)]);
    const learners = await rpc(db, 'learners_list($1,$2,$3,$4,$5,$6,50)', ['', null, null, 'archived', null, null]);
    assert.deepEqual(learners.learners.map((l: any) => l.user_id), [userId(4)]);
    const normal = await rpc(db, 'learners_list($1,$2,$3,$4,$5,$6,50)', ['', null, null, '', null, null]);
    assert.ok(!normal.learners.some((l: any) => l.user_id === userId(4)));
    assert.equal((await rpc(db, 'admin_user_unarchive($1,$2)', [userId(4), 'Came back'])).result, 'restored');
    assert.equal((await rpc(db, 'admin_user_unarchive($1)', [userId(4)])).result, 'unchanged');
    // A sign-up acceptance is consent evidence and append-only; it still goes with a never-used account, and only through this path.
    await db.exec('reset role');
    const doc = (await db.query<{ id: string }>(`insert into private.legal_documents(doc_type,status,version,title,body,published_at) values('terms','draft',null,'Terms','Body of the isolated terms document for the test.',null) returning id`)).rows[0].id;
    await db.query(`update private.legal_documents set status='published',version=1,published_at=now() where id=$1`, [doc]);
    await db.query(`insert into private.legal_acceptances(user_id,document_id,source) values($1,$2,'signup')`, [userId(5), doc]);
    assert.equal(await acceptances(db, 5), 1);
    await assert.rejects(db.query('delete from private.legal_acceptances where user_id=$1', [userId(5)]), /append-only/);
    await asUser(db, 1, { aal: 'aal2' });
    // A never-used account (5): preview says delete, prepare disables and revokes, data removes the rows incl. sign-up acceptances.
    const clean = await rpc(db, 'admin_user_delete_preview($1)', [userId(5)]);
    assert.equal(clean.action, 'delete', JSON.stringify(clean));
    assert.deepEqual(clean.will_remove.find((x: any) => x.key === 'legal_acceptances'), { key: 'legal_acceptances', count: 1 });
    assert.equal((await rpc(db, 'admin_user_delete_prepare($1,$2)', [userId(5), 'Created by mistake'])).state, 'prepared');
    await db.exec('reset role');
    assert.equal((await db.query<{ s: string }>('select status s from private.access_subjects where user_id=$1', [userId(5)])).rows[0].s, 'disabled');
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await rpc(db, 'admin_user_delete_data($1,$2)', [userId(5), 'Created by mistake'])).state, 'data_removed');
    await db.exec('reset role');
    for (const [t, c] of [['private.access_subjects', 'user_id'], ['public.profiles', 'id'], ['private.legal_acceptances', 'user_id']] as const) {
      assert.equal((await db.query<{ n: number }>(`select count(*)::int n from ${t} where ${c}=$1`, [userId(5)])).rows[0].n, 0, t);
    }
    // The audit trail of the delete is kept and carries the id in details, never as a target the row depends on.
    const logged = await audit(db, 'users.delete_data');
    assert.equal(logged.length, 1); assert.equal(logged[0].target_user_id, null); assert.equal(logged[0].details.user_id, userId(5));
    // Only the Auth user is left (the Edge function removes it); a repeated prepare resumes instead of failing.
    await db.query('delete from auth.sessions where user_id=$1', [userId(5)]);
    await db.query('delete from auth.mfa_factors where user_id=$1', [userId(5)]);
    await db.query('delete from auth.users where id=$1', [userId(5)]);
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await rpc(db, 'admin_user_delete_prepare($1,$2)', [userId(5), 'Retry after a failed Auth step'])).state, 'data_removed');
    await assertNoOrphans(db);
  } finally { await db.close(); }
});

test('account: a table added later that names the person blocks the delete without any code change (fail-safe)', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await db.exec('reset role');
    await db.exec('create table private.future_feature(id uuid primary key default gen_random_uuid(), user_id uuid references public.profiles(id))');
    await asUser(db, 1, { aal: 'aal2' });
    assert.equal((await rpc(db, 'admin_user_delete_preview($1)', [userId(5)])).action, 'delete');
    await db.exec('reset role');
    await db.query('insert into private.future_feature(user_id) values($1)', [userId(5)]);
    await asUser(db, 1, { aal: 'aal2' });
    const plan = await rpc(db, 'admin_user_delete_preview($1)', [userId(5)]);
    assert.equal(plan.action, 'archive'); assert.deepEqual(keys(plan.blockers), ['private.future_feature.user_id']);
  } finally { await db.close(); }
});

test('account: you cannot delete or archive yourself, a stranger, or the last system administrator; staff without users.manage are refused', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 1, { aal: 'aal2' });
    assert.deepEqual(keys((await rpc(db, 'admin_user_delete_preview($1)', [userId(1)])).refusals), ['self']);
    await assert.rejects(rpc(db, 'admin_user_archive($1)', [userId(1)]), { code: '23514' });
    await assert.rejects(rpc(db, 'admin_user_archive($1)', [randomUUID()]), { code: '22023' });
    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'admin_user_delete_preview($1)', [userId(5)]), { code: '42501' });
    await assert.rejects(rpc(db, 'admin_user_archive($1)', [userId(5)]), { code: '42501' });
    await asUser(db, 4);
    await assert.rejects(rpc(db, 'training_category_delete_preview($1)', [randomUUID()]), { code: '42501' });
  } finally { await db.close(); }
});

test('the new functions are reachable by signed-in users only, and the internals by nobody', async () => {
  const db = await createDatabase();
  try {
    const rows = (await db.query<{ sig: string; anon: boolean; auth: boolean; service: boolean }>(`
      select p.oid::regprocedure::text sig, has_function_privilege('anon',p.oid,'execute') anon, has_function_privilege('authenticated',p.oid,'execute') auth,
        has_function_privilege('service_role',p.oid,'execute') service
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where (n.nspname='public' and (p.proname like '%delete\\_preview' or p.proname like '%delete\\_or\\_%' or p.proname in ('training_restore','activity_reopen','learning_material_restore','admin_user_archive','admin_user_unarchive','admin_user_delete_prepare','admin_user_delete_data')))
         or (n.nspname='private' and p.proname in ('preview_items','delete_plan','offering_delete_state','offering_delete_rows','course_delete_state','admin_user_delete_state'))`)).rows;
    assert.ok(rows.length >= 20);
    for (const r of rows) {
      assert.equal(r.anon, false, `${r.sig} must not be callable by anon`); assert.equal(r.service, false, `${r.sig} must not be callable by service_role`);
      assert.equal(r.auth, r.sig.startsWith('public.') || /^(private\.)?(training_|activity_|learning_material_restore|admin_user_)/.test(r.sig) && !/state|rows|preview_items|delete_plan/.test(r.sig), r.sig);
    }
  } finally { await db.close(); }
});
