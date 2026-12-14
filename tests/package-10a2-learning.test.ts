import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asUser } from './helpers/database';

const questions = [{ text: 'Choose one correct answer', choices: ['First', 'Second', 'Third'], correct: 1 }, { text: 'Choose another correct answer', choices: ['Alpha', 'Beta'], correct: 0 }];
async function fixture() {
  const f = await productFixture();
  const enrollment = await f.enroll();
  await asUser(f.db, 3, { aal: 'aal2' });
  const assignment = randomUUID();
  await rpc(f.db, 'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)', [assignment, f.offering.id, 'Text assignment', 'Explain the approach in your own words.', '2020-01-01', '2098-01-01', 2, 15, 10]);
  const assessment = await rpc<string>(f.db, 'assessment_publish($1,$2,$3,$4,20,2,5000,$5,$6)', [f.offering.id, 'Learning check', 'Read carefully', JSON.stringify(questions), '2020-01-01', '2098-01-01']);
  const feedback = randomUUID();
  await rpc(f.db, 'feedback_publish($1,$2,$3,$4,$5,$6)', [feedback, f.offering.id, 'Course rating', 'How was the course overall?', '2020-01-01', '2098-01-01']);
  return { ...f, enrollment, assignment, assessment, feedback };
}
const actions = async (db: Awaited<ReturnType<typeof productFixture>>['db'], action: string) => {
  await db.exec('reset role');
  return (await db.query<{ details: Record<string, unknown>; reason: string }>('select details, reason from private.audit_events where action=$1 order by created_at', [action])).rows;
};

test('an assignment is fully editable before any submission and every edit is a logged version', async () => {
  const { db, assignment, offering } = await fixture();
  try {
    await asUser(db, 3, { aal: 'aal2' });
    const edited = await rpc(db, 'activity_update($1,$2,1,$3,$4)', ['assignment', assignment, JSON.stringify({ title: 'Edited title', instructions: 'New instructions that are long enough.', max_score: 20, pass_score: 12, due_at: '2098-02-01T00:00:00Z' }), 'Clarify the task']);
    assert.equal(edited.version, 2);
    assert.deepEqual(edited.changed_fields, ['due_at', 'instructions', 'max_score', 'pass_score', 'title']);
    await assert.rejects(rpc(db, 'activity_update($1,$2,1,$3,$4)', ['assignment', assignment, JSON.stringify({ title: 'Stale edit' }), 'Stale version']), { code: '40001' });
    await assert.rejects(rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assignment', assignment, JSON.stringify({ title: 'Long reason' }), 'x'.repeat(501)]), { code: '22023' });
    await assert.rejects(rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assignment', assignment, JSON.stringify({ title: 'Edited title' }), 'Nothing changes']), { code: '22023' });
    await assert.rejects(rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assignment', assignment, JSON.stringify({ offering_id: offering.id }), 'Unknown field']), { code: '22023' });
    const logged = await actions(db, 'learning.assignment_edited');
    assert.equal(logged.length, 1);
    assert.equal(logged[0]?.reason, 'Clarify the task');
    assert.equal(logged[0]?.details.after_learner_work, false);
    const stored = (await db.query<{ n: number }>('select count(*)::int n from private.learning_activity_revisions where kind=$1 and activity_id=$2', ['assignment', assignment])).rows[0].n;
    assert.equal(stored, 1);
    // The learner is told when the instructions changed.
    await asUser(db, 4);
    const detail = await rpc(db, 'assignment_detail($1,true)', [assignment]);
    assert.equal(detail.assignment.title, 'Edited title');
    assert.ok(detail.assignment.instructions_edited_at, 'the learner page can say «عُدّلت التعليمات في …»');
  } finally { await db.close(); }
});

test('after a submission only the title, instructions, a later deadline and more submissions can change; deleting is refused', async () => {
  const { db, assignment, offering } = await fixture();
  try {
    await asUser(db, 4);
    await rpc(db, 'assignment_write($1,$2,$3,0,true)', [assignment, randomUUID(), 'First answer']);
    await asUser(db, 3, { aal: 'aal2' });
    const ok = await rpc(db, 'activity_update($1,$2,1,$3,$4)', ['assignment', assignment, JSON.stringify({ title: 'Renamed', instructions: 'Clearer instructions for everyone.', due_at: '2098-03-01T00:00:00Z', max_submissions: 3 }), 'Extend after submissions']);
    assert.equal(ok.version, 2);
    for (const [changes, label] of [[{ max_score: 20 }, 'score'], [{ pass_score: 5 }, 'pass score'], [{ due_at: '2098-02-01T00:00:00Z' }, 'shorter deadline'], [{ max_submissions: 2 }, 'fewer submissions'], [{ available_from: '2030-01-01T00:00:00Z' }, 'later start']] as const) {
      await assert.rejects(rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assignment', assignment, JSON.stringify(changes), `Try ${label}`]), { code: '23514' }, label);
    }
    await assert.rejects(rpc(db, 'activity_delete($1,$2,2,$3)', ['assignment', assignment, 'Delete with work']), { code: '23514' });
    const logged = await actions(db, 'learning.assignment_edited');
    assert.equal(logged.at(-1)?.details.after_learner_work, true);
    // The offering stays the same one: nothing leaked to another offering.
    assert.equal(logged.at(-1)?.details.offering_id, offering.id);
  } finally { await db.close(); }
});

test('an item nobody worked on can be deleted; the snapshot stays in the revisions and the audit', async () => {
  const { db, assignment, feedback, assessment } = await fixture();
  try {
    await asUser(db, 3, { aal: 'aal2' });
    await rpc(db, 'activity_delete($1,$2,1,$3)', ['assignment', assignment, 'Created by mistake']);
    await rpc(db, 'activity_delete($1,$2,1,$3)', ['feedback', feedback, 'Not needed']);
    await rpc(db, 'activity_delete($1,$2,1,$3)', ['assessment', assessment, 'Replaced by another quiz']);
    assert.equal((await actions(db, 'learning.assignment_deleted')).length, 1);
    const kept = (await db.query<{ n: number }>("select count(*)::int n from private.learning_activity_revisions where changed_fields=array['deleted']")).rows[0].n;
    assert.equal(kept, 3);
    assert.equal((await db.query<{ n: number }>('select count(*)::int n from private.learning_assignments')).rows[0].n, 0);
  } finally { await db.close(); }
});

test('a quiz keeps its questions and pass mark once an attempt exists, but can be extended; a rating form keeps its question', async () => {
  const { db, assessment, feedback } = await fixture();
  try {
    await asUser(db, 3, { aal: 'aal2' });
    const changed = [{ text: 'A new question here', choices: ['One', 'Two'], correct: 0 }];
    await rpc(db, 'activity_update($1,$2,1,$3,$4)', ['assessment', assessment, JSON.stringify({ questions: changed, pass_bps: 8000, duration_minutes: 30 }), 'Rewrite before anyone starts']);
    await assert.rejects(rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assessment', assessment, JSON.stringify({ questions: [{ text: 'x', choices: ['a'], correct: 0 }] }), 'Invalid question']), { code: '22023' });
    await asUser(db, 4);
    const attempt = await rpc<string>(db, 'assessment_start($1)', [assessment]);
    await rpc(db, 'assessment_submit($1,$2)', [attempt, '[0]']);
    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assessment', assessment, JSON.stringify({ questions }), 'Change after attempt']), { code: '23514' });
    await assert.rejects(rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assessment', assessment, JSON.stringify({ pass_bps: 1000 }), 'Lower the pass mark']), { code: '23514' });
    await assert.rejects(rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assessment', assessment, JSON.stringify({ available_until: '2097-01-01T00:00:00Z' }), 'Shorten']), { code: '23514' });
    const ok = await rpc(db, 'activity_update($1,$2,2,$3,$4)', ['assessment', assessment, JSON.stringify({ title: 'Quiz renamed', instructions: 'Updated instructions', available_until: '2099-01-01T00:00:00Z', max_attempts: 4 }), 'Give more time']);
    assert.equal(ok.version, 3);
    await assert.rejects(rpc(db, 'activity_delete($1,$2,3,$3)', ['assessment', assessment, 'Delete with attempt']), { code: '23514' });
    // Rating form: one response locks the question.
    await asUser(db, 4);
    await rpc(db, 'feedback_submit($1,5)', [feedback]);
    await asUser(db, 3, { aal: 'aal2' });
    await assert.rejects(rpc(db, 'activity_update($1,$2,1,$3,$4)', ['feedback', feedback, JSON.stringify({ question: 'A different question now?' }), 'Change question']), { code: '23514' });
    await rpc(db, 'activity_update($1,$2,1,$3,$4)', ['feedback', feedback, JSON.stringify({ title: 'Course rating (renamed)', available_until: '2099-01-01T00:00:00Z' }), 'Rename and extend']);
    await assert.rejects(rpc(db, 'activity_delete($1,$2,2,$3)', ['feedback', feedback, 'Delete with response']), { code: '23514' });
  } finally { await db.close(); }
});

test('only the assigned trainer and administrators edit, delete or read results; learners and others cannot', async () => {
  const { db, assignment, assessment, feedback, offering } = await fixture();
  try {
    for (const user of [4, 5]) {
      await asUser(db, user);
      await assert.rejects(rpc(db, 'activity_update($1,$2,1,$3,$4)', ['assignment', assignment, JSON.stringify({ title: 'Hijack' }), 'Not allowed']), { code: '42501' });
      await assert.rejects(rpc(db, 'activity_delete($1,$2,1,$3)', ['assessment', assessment, 'Not allowed']), { code: '42501' });
      for (const [kind, id] of [['assignment', assignment], ['assessment', assessment], ['feedback', feedback]]) await assert.rejects(rpc(db, 'activity_results($1,$2)', [kind, id]), { code: '42501' });
      await assert.rejects(rpc(db, 'learning_matrix($1)', [offering.id]), { code: '42501' });
      await assert.rejects(rpc(db, 'learning_export_log($1,$2,3)', ['assignment', assignment]), { code: '42501' });
    }
    await asUser(db, 2, { aal: 'aal2' });
    assert.equal((await rpc(db, 'activity_update($1,$2,1,$3,$4)', ['assignment', assignment, JSON.stringify({ title: 'Admin edit' }), 'Administrator correction'])).version, 2);
  } finally { await db.close(); }
});

test('result tables: summary, learner rows, per-question rate, anonymous rating distribution, matrix and a logged export', async () => {
  const { db, assignment, assessment, feedback, offering, enrollment } = await fixture();
  try {
    await asUser(db, 3, { aal: 'aal2' });
    let results = await rpc(db, 'activity_results($1,$2)', ['assignment', assignment]);
    assert.equal(results.summary.enrolled, 1);
    assert.equal(results.learner_work, false);
    assert.equal(results.summary.submitted, 0);
    assert.equal(results.rows[0].status, 'not_submitted');
    assert.equal(results.full_score, 15);
    assert.equal(results.pass_score, 10);
    await asUser(db, 4);
    const first = randomUUID();
    await rpc(db, 'assignment_write($1,$2,$3,0,true)', [assignment, first, 'First answer']);
    const attempt = await rpc<string>(db, 'assessment_start($1)', [assessment]);
    await rpc(db, 'assessment_submit($1,$2)', [attempt, '[1,1]']);
    await rpc(db, 'feedback_submit($1,4)', [feedback]);
    await asUser(db, 3, { aal: 'aal2' });
    results = await rpc(db, 'activity_results($1,$2)', ['assignment', assignment]);
    assert.equal(results.rows[0].status, 'awaiting');
    assert.equal(results.learner_work, true);
    assert.equal(results.summary.awaiting, 1);
    await rpc(db, 'assignment_review($1,0,$2,12,$3,$4)', [first, 'graded', 'Good work overall', 'Initial review']);
    results = await rpc(db, 'activity_results($1,$2)', ['assignment', assignment]);
    assert.deepEqual([results.rows[0].status, results.rows[0].score, results.rows[0].passed, results.rows[0].attempts], ['approved', 12, true, 1]);
    assert.deepEqual([results.summary.approved, results.summary.passed, Number(results.summary.average), Number(results.summary.pass_rate)], [1, 1, 12, 100]);
    const quiz = await rpc(db, 'activity_results($1,$2)', ['assessment', assessment]);
    assert.equal(quiz.rows[0].status, 'passed');
    assert.equal(quiz.rows[0].score, 1);
    assert.equal(quiz.rows[0].full, 2);
    assert.deepEqual(quiz.questions.map((item: { correct_percent: number }) => Number(item.correct_percent)), [100, 0]);
    const rating = await rpc(db, 'activity_results($1,$2)', ['feedback', feedback]);
    assert.deepEqual(rating.summary.distribution, [0, 0, 0, 1, 0]);
    assert.equal(Number(rating.summary.average), 4);
    assert.equal(rating.rows.length, 0, 'ratings carry no names');
    assert.equal(JSON.stringify(rating).includes('full_name'), false);
    const matrix = await rpc(db, 'learning_matrix($1)', [offering.id]);
    assert.equal(matrix.items.length, 2);
    assert.equal(matrix.rows.length, 1);
    assert.equal(matrix.rows[0].enrollment_id, enrollment);
    assert.equal(matrix.rows[0].cells[assignment].status, 'approved');
    assert.equal(matrix.rows[0].cells[assessment].status, 'passed');
    await rpc(db, 'learning_export_log($1,$2,1)', ['assignment', assignment]);
    const exported = await actions(db, 'learning.results_exported');
    assert.equal(exported.length, 1);
    assert.equal(exported[0]?.details.rows, 1);
  } finally { await db.close(); }
});

test('a material is edited with a reason as a new version and «deleted» means hidden from learners and audited', async () => {
  const { db, offering } = await fixture();
  try {
    await asUser(db, 3, { aal: 'aal2' });
    const id = await rpc<string>(db, 'learning_material_save($1,null,$2,$3,$4,true,$5,null,0)', [offering.id, 'Reading', 'Chapter one text', '', '2020-01-01']);
    await rpc(db, 'learning_material_edit($1,$2,$3,$4,$5,true,$6,null,1,$7)', [offering.id, id, 'Reading (revised)', 'Chapter one text, corrected', '', '2020-01-01', 'Fix a typo']);
    assert.equal((await actions(db, 'learning.material_edited')).length, 1);
    await assert.rejects(rpc(db, 'learning_material_edit($1,$2,$3,$4,$5,true,$6,null,1,$7)', [offering.id, id, 'Stale', 'Stale body', '', '2020-01-01', 'Stale version']), { code: '40001' });
    await asUser(db, 4);
    assert.equal((await rpc(db, 'learning_workspace($1,true)', [offering.id])).materials.length, 1);
    await asUser(db, 3, { aal: 'aal2' });
    await rpc(db, 'learning_material_delete($1,$2,2,$3)', [offering.id, id, 'Obsolete material']);
    await asUser(db, 4);
    assert.equal((await rpc(db, 'learning_workspace($1,true)', [offering.id])).materials.length, 0);
    await asUser(db, 3, { aal: 'aal2' });
    assert.equal((await rpc(db, 'learning_workspace($1,false)', [offering.id])).materials.length, 0);
    assert.equal((await actions(db, 'learning.material_deleted')).length, 1);
    await assert.rejects(rpc(db, 'learning_material_edit($1,$2,$3,$4,$5,true,$6,null,3,$7)', [offering.id, id, 'Again', 'Body', '', '2020-01-01', 'Edit deleted']), { code: '22023' });
  } finally { await db.close(); }
});
