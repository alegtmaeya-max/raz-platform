import test from 'node:test';
import assert from 'node:assert/strict';
import { productFixture, productRpc as rpc } from './helpers/product';
import { asUser,asAnon,sessionId } from './helpers/database';
const questions=[{text:'Choose one correct answer',choices:['First','Second','Third','Fourth'],correct:1},{text:'Choose another correct answer',choices:['Alpha','Beta'],correct:0}];
async function assessmentFixture(overrides:{start?:string;end?:string;attempts?:number}={}) {
  const f=await productFixture();const enrollment=await f.enroll();await asUser(f.db,3,{aal:'aal2'});
  const assessment=await rpc<string>(f.db,'assessment_publish($1,$2,$3,$4,20,$5,5000,$6,$7)',[f.offering.id,'Learning check','Read carefully',JSON.stringify(questions),overrides.attempts??2,overrides.start??'2020-01-01',overrides.end??'2099-01-01']);
  await asUser(f.db,4);return {...f,enrollment,assessment};
}
test('assessment questions are gated, keys stay private, grading is exact and submission is idempotent',async()=>{
  const f=await assessmentFixture();const {db,offering,assessment}=f;
  try{
    let view=await rpc(db,'assessment_workspace($1,true)',[offering.id]);
    assert.equal(view.assessments[0].questions.length,0);
    const attempt=await rpc(db,'assessment_start($1)',[assessment]);
    assert.equal(await rpc(db,'assessment_start($1)',[assessment]),attempt);
    view=await rpc(db,'assessment_workspace($1,true)',[offering.id]);
    assert.deepEqual(view.assessments[0].questions,questions.map(({correct,...q})=>q));
    assert.equal(JSON.stringify(view).includes('"correct":'),false);
    assert.equal(await rpc(db,'assessment_save_draft($1,$2,0)',[attempt,'[1,null]']),1);
    await assert.rejects(rpc(db,'assessment_save_draft($1,$2,0)',[attempt,'[0,null]']),{code:'40001'});
    view=await rpc(db,'assessment_workspace($1,true)',[offering.id]);assert.deepEqual(view.attempts[0].draft.answers,[1,null]);
    await assert.rejects(rpc(db,'assessment_submit($1,$2)',[attempt,'[1]']));
    await assert.rejects(rpc(db,'assessment_submit($1,$2)',[attempt,'[1,2]']));
    const result=await rpc(db,'assessment_submit($1,$2)',[attempt,'[1,1]']);
    assert.deepEqual(result,{status:'submitted',correct_count:1,total_count:2,passed:true});
    assert.deepEqual(await rpc(db,'assessment_submit($1,$2)',[attempt,'[0,0]']),result);
    await assert.rejects(rpc(db,'assessment_save_draft($1,$2,1)',[attempt,'[0,0]']),{code:'23514'});
    await db.exec('reset role');
    assert.equal((await db.query<{n:number}>("select count(*)::int n from private.audit_events where action='learning.attempt_finished'")).rows[0].n,1);
    await assert.rejects(db.query('update private.learning_attempts set passed=false where id=$1',[attempt]));
    await assert.rejects(db.query("update private.learning_assessments set title='Changed' where id=$1",[assessment]));
  }finally{await db.close();}
});
test('other learners, anonymous users, revoked sessions and direct table writes cannot operate an attempt',async()=>{
  const {db,offering,assessment}=await assessmentFixture();
  try{
    const attempt=await rpc(db,'assessment_start($1)',[assessment]);
    await asUser(db,5);
    await assert.rejects(rpc(db,'assessment_workspace($1,true)',[offering.id]),{code:'42501'});
    await assert.rejects(rpc(db,'assessment_start($1)',[assessment]),{code:'42501'});
    await assert.rejects(rpc(db,'assessment_submit($1,$2)',[attempt,'[1,0]']),{code:'42501'});
    await assert.rejects(db.query('select * from private.learning_assessments'),{code:'42501'});
    await asAnon(db);await assert.rejects(rpc(db,'assessment_start($1)',[assessment]),{code:'42501'});
    await db.exec('reset role');await db.query('delete from auth.sessions where id=$1',[sessionId(4)]);await asUser(db,4);
    await assert.rejects(rpc(db,'assessment_submit($1,$2)',[attempt,'[1,0]']),{code:'42501'});
  }finally{await db.close();}
});
test('attempt limits and closure preserve an in-flight attempt, then prevent new starts',async()=>{
  const {db,assessment}=await assessmentFixture({attempts:1});
  try{
    const attempt=await rpc(db,'assessment_start($1)',[assessment]);
    await asUser(db,3,{aal:'aal2'});await rpc(db,'assessment_close($1,$2)',[assessment,'Close after publication']);
    await asUser(db,4);assert.equal(await rpc(db,'assessment_start($1)',[assessment]),attempt);
    assert.equal((await rpc(db,'assessment_submit($1,$2)',[attempt,'[1,0]'])).passed,true);
    await assert.rejects(rpc(db,'assessment_start($1)',[assessment]),{code:'23514'});
    await db.exec('reset role');await db.query('update private.learning_assessments set is_open=true where id=$1',[assessment]);
    await asUser(db,4);await assert.rejects(rpc(db,'assessment_start($1)',[assessment]),{code:'23514'});
  }finally{await db.close();}
});
test('server deadline expires an attempt even when the submitted answers are correct',async()=>{
  const {db,assessment,enrollment}=await assessmentFixture();
  try{
    // Seed a historical attempt as the database owner; do not use sleeps or alter protected history.
    await db.exec('reset role');
    const attempt=(await db.query<{id:string}>("insert into private.learning_attempts(assessment_id,enrollment_id,attempt_number,started_at,deadline) values($1,$2,1,clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour') returning id",[assessment,enrollment])).rows[0].id;
    await asUser(db,4);
    const result=await rpc(db,'assessment_submit($1,$2)',[attempt,'[1,0]']);
    assert.deepEqual(result,{status:'expired',correct_count:0,total_count:2,passed:false});
    const next=await rpc(db,'assessment_start($1)',[assessment]);assert.notEqual(next,attempt);
    await rpc(db,'assessment_submit($1,$2)',[next,'[0,1]']);
    await assert.rejects(rpc(db,'assessment_start($1)',[assessment]),{code:'23514'});
  }finally{await db.close();}
});
test('future assessments are hidden, and malformed or unauthorized publication is rejected',async()=>{
  const {db,offering,assessment}=await assessmentFixture({start:'2098-01-01'});
  const publish=(q:unknown)=>rpc(db,'assessment_publish($1,$2,$3,$4,20,2,8000,$5,$6)',[offering.id,'Invalid check','',JSON.stringify(q),'2020-01-01','2099-01-01']);
  try{
    assert.equal((await rpc(db,'assessment_workspace($1,true)',[offering.id])).assessments.length,0);
    await assert.rejects(rpc(db,'assessment_start($1)',[assessment]),{code:'23514'});
    await assert.rejects(publish(questions),{code:'42501'});
    await asUser(db,3,{aal:'aal2'});
    for(const q of [[],{},[{text:'Test',choices:['same','same'],correct:0}],[{text:'Test',choices:['a','b'],correct:2}],[{text:'Test',choices:['a','b'],correct:0,privateData:'bad'}]])await assert.rejects(publish(q));
  }finally{await db.close();}
});
