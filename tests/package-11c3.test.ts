import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asUser, asAnon } from './helpers/database';
import { productFixture, productRpc as rpc } from './helpers/product';

const migration = readFileSync(new URL('../supabase/migrations/20261217100000_package_11c3.sql', import.meta.url), 'utf8');
const md5 = (text: string) => createHash('md5').update(text).digest('hex');
const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();
const same = (a: string[], b: string[]) => assert.deepEqual([...a].sort(), [...b].sort());

test('the two replaced workspace functions differ from the live dev bodies only by the added visibility conditions (md5 proof)', () => {
  const body = (name: string) => {
    const start = migration.indexOf(`CREATE OR REPLACE FUNCTION private.${name}(`);
    const open = migration.indexOf('$function$', start) + '$function$'.length;
    return migration.slice(open, migration.indexOf('$function$', open));
  };
  const undo = (text: string) => text
    .replace("(editor or (a.available_from<=statement_timestamp() and (a.is_open or exists(select 1 from private.learning_submissions s where s.assignment_id=a.id and s.enrollment_id=e) or exists(select 1 from private.learning_assignment_drafts d where d.assignment_id=a.id and d.enrollment_id=e))))),", '(editor or a.available_from<=statement_timestamp())),')
    .replace('(editor or (f.available_from<=statement_timestamp() and (f.is_open or exists(select 1 from private.learning_feedback_responses r where r.form_id=f.id and r.enrollment_id=e))))),', '(editor or f.available_from<=statement_timestamp())),')
    .replace('(editor or (a.available_from<=statement_timestamp() and (a.is_open or exists(select 1 from private.learning_attempts w2 where w2.assessment_id=a.id and w2.enrollment_id=own_id))))),', '(editor or a.available_from<=statement_timestamp())),');
  // md5 of prosrc read from the live dev project on 2026-12-17, before this package.
  assert.equal(md5(undo(body('activity_workspace'))), '8fb303e1e492a341634b7be2bdc66b5d');
  assert.equal(md5(undo(body('assessment_workspace'))), '9bb9d682fa878ec9f5e35ce77e8dfb55');
  assert.notEqual(md5(body('activity_workspace')), '8fb303e1e492a341634b7be2bdc66b5d');
});

test('a closed activity disappears for a learner with no work, stays for one who worked, and returns on reopen; trainers always see everything', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    // The fixture offering has one seat; a second learner needs another (set directly, as the superuser).
    await db.exec('reset role'); await db.query('update public.offerings set capacity=5 where id=$1', [f.offering.id]);
    await asUser(db, 4); await f.enroll();
    await asUser(db, 5); await f.enroll();
    await asUser(db, 3, { aal: 'aal2' });
    const quiz = JSON.stringify([{ text: 'Pick the right one', choices: ['A', 'B'], correct: 0 }]);
    const worked = { assignment: randomUUID(), feedback: randomUUID(), assessment: '' };
    const spare = { assignment: randomUUID(), feedback: randomUUID(), assessment: '' };
    for (const set of [worked, spare]) {
      await rpc(db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [set.assignment, f.offering.id, `Task ${set.assignment.slice(0, 4)}`, 'Explain the approach in your own words.', '2020-01-01', '2098-01-01', 2, 15, 10]);
      await rpc(db, 'feedback_publish($1,$2,$3,$4,$5,$6)', [set.feedback, f.offering.id, `Rating ${set.feedback.slice(0, 4)}`, 'How was the course overall?', '2020-01-01', '2098-01-01']);
      set.assessment = await rpc<string>(db, 'assessment_publish($1,$2,$3,$4,20,2,5000,$5,$6)', [f.offering.id, `Check ${set.feedback.slice(0, 4)}`, 'Read carefully', quiz, '2020-01-01', '2098-01-01']);
    }
    const all = [worked.assignment, spare.assignment, worked.feedback, spare.feedback, worked.assessment, spare.assessment];
    const view = async (user: number) => {
      await asUser(db, user, user === 3 ? { aal: 'aal2' } : {});
      const [a, b] = [await rpc(db, 'activity_workspace($1,$2)', [f.offering.id, user !== 3]), await rpc(db, 'assessment_workspace($1,$2)', [f.offering.id, user !== 3])];
      return { ids: ids([...a.assignments, ...a.feedback, ...b.assessments]), activity: a, assessment: b };
    };
    // Learner 4 works on one of each.
    await asUser(db, 4);
    await rpc(db, 'assignment_write($1,$2,$3,0,true)', [worked.assignment, randomUUID(), 'First answer']);
    await rpc(db, 'feedback_submit($1,5)', [worked.feedback]);
    await rpc(db, 'assessment_start($1)', [worked.assessment]);

    // Open: everyone sees all six, as before this package.
    same((await view(5)).ids, all); same((await view(4)).ids, all); same((await view(3)).ids, all);

    // Close all six.
    await asUser(db, 3, { aal: 'aal2' });
    for (const kind of ['assignment', 'feedback'] as const) for (const set of [worked, spare]) await rpc(db, 'activity_close($1,$2)', [kind, set[kind]]);
    for (const set of [worked, spare]) await rpc(db, 'assessment_close($1)', [set.assessment]);

    same((await view(5)).ids, []);
    const learner = await view(4);
    same(learner.ids, [worked.assignment, worked.feedback, worked.assessment]);
    assert.equal(learner.activity.feedback[0].own_rating, 5, 'the learner who responded still sees their own rating');
    assert.equal(learner.assessment.attempts.length, 1, 'the attempt is still listed');
    assert.equal((await view(5)).assessment.attempts.length, 0);
    same((await view(3)).ids, all);

    // Reopening brings the untouched ones back for the learner with no work.
    await asUser(db, 3, { aal: 'aal2' });
    for (const kind of ['assignment', 'feedback', 'assessment'] as const) await rpc(db, 'activity_reopen($1,$2)', [kind, spare[kind]]);
    same((await view(5)).ids, [spare.assignment, spare.feedback, spare.assessment]);
    same((await view(4)).ids, [worked.assignment, worked.feedback, worked.assessment, spare.assignment, spare.feedback, spare.assessment]);

    // A saved draft counts as having tried: learner 5 saves a draft on the reopened assignment, then it is closed again.
    await asUser(db, 5);
    await rpc(db, 'assignment_write($1,$2,$3,0,false)', [spare.assignment, randomUUID(), 'half answer']);
    await asUser(db, 3, { aal: 'aal2' });
    await rpc(db, 'activity_close($1,$2)', ['assignment', spare.assignment]);
    same((await view(5)).activity.assignments.map((a: { id: string }) => a.id), [spare.assignment]);
  } finally { await db.close(); }
});

test('deleted materials are listed for editors only, with title, version and deletion time, and restore as unpublished drafts', async () => {
  const f = await productFixture(); const { db } = f;
  try {
    await asUser(db, 4); await f.enroll();
    await asUser(db, 3, { aal: 'aal2' });
    assert.deepEqual(await rpc(db, 'learning_materials_deleted($1)', [f.offering.id]), []);
    const material = await rpc<string>(db, 'learning_material_save($1,null,$2,$3,$4,true,$5,null,0)', [f.offering.id, 'Reading', 'Chapter one text', 'https://example.com/chapter', '2020-01-01']);
    assert.deepEqual(await rpc(db, 'learning_materials_deleted($1)', [f.offering.id]), [], 'a live material is not listed');
    const workspace = await rpc(db, 'learning_workspace($1,false)', [f.offering.id]);
    const version = workspace.materials.find((m: { id: string }) => m.id === material).version;
    await rpc(db, 'learning_material_delete($1,$2,$3,$4)', [f.offering.id, material, version, 'Removed']);
    const list = await rpc<Record<string, unknown>[]>(db, 'learning_materials_deleted($1)', [f.offering.id]);
    assert.equal(list.length, 1);
    assert.deepEqual(Object.keys(list[0]).sort(), ['deleted_at', 'id', 'title', 'version'], 'no body, link or files are exposed');
    assert.equal(list[0].id, material); assert.equal(list[0].title, 'Reading');
    await rpc(db, 'learning_material_restore($1,$2,$3)', [f.offering.id, material, list[0].version]);
    assert.deepEqual(await rpc(db, 'learning_materials_deleted($1)', [f.offering.id]), []);

    // Not for learners, nor for a trainer of another offering, nor for a signed-out visitor.
    await asUser(db, 4);
    await assert.rejects(rpc(db, 'learning_materials_deleted($1)', [f.offering.id]), { code: '42501' });
    await asUser(db, 5);
    await assert.rejects(rpc(db, 'learning_materials_deleted($1)', [f.offering.id]), { code: '42501' });
    await asAnon(db);
    await assert.rejects(rpc(db, 'learning_materials_deleted($1)', [f.offering.id]));
    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'learning_materials_deleted($1)', [randomUUID()]), { code: '42501' });
  } finally { await db.close(); }
});
