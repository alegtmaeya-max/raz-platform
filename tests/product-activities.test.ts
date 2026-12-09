import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productFixture,productRpc as rpc} from './helpers/product';
import {asUser,asAnon,userId,sessionId,makeTrainer} from './helpers/database';
async function fixture(options:{from?:string;due?:string;max?:number}={}){
  const f=await productFixture();const enrollment=await f.enroll();await asUser(f.db,3,{aal:'aal2'});
  const assignment=randomUUID();
  const args=[assignment,f.offering.id,'Text assignment','Explain the approach in your own words.',options.from??'2020-01-01',options.due??'2099-01-01',options.max??2,100,70];
  await rpc(f.db,'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)',args);await asUser(f.db,4);
  return {...f,enrollment,assignment,args};
}
test('assignment drafts resume, reject stale writes, and submission replay preserves one immutable copy',async()=>{
  const {db,assignment}=await fixture();const request=randomUUID();
  try{
    assert.equal((await rpc(db,'assignment_write($1,null,$2,0,false)',[assignment,'Draft answer'])).draft_version,1);
    await assert.rejects(rpc(db,'assignment_write($1,null,$2,0,false)',[assignment,'Overwrite draft']),{code:'40001'});
    const detail=await rpc(db,'assignment_detail($1,true)',[assignment]);assert.equal(detail.draft.body,'Draft answer');assert.equal(detail.can_submit,true);
    const result=await rpc(db,'assignment_write($1,$2,$3,1,true)',[assignment,request,'Final answer']);
    assert.equal(result.attempt_number,1);
    assert.equal((await rpc(db,'assignment_write($1,$2,$3,1,true)',[assignment,request,'Final answer'])).submission_id,request);
    await assert.rejects(rpc(db,'assignment_write($1,$2,$3,2,true)',[assignment,request,'Changed answer']),{code:'40001'});
    const after=await rpc(db,'assignment_detail($1,true)',[assignment]);assert.equal(after.submissions.length,1);assert.equal(after.can_submit,false);
    await db.exec('reset role');await assert.rejects(db.query('update private.learning_submissions set body=$1 where id=$2',['Changed',request]),{code:'42501'});
    assert.equal((await db.query<{n:number}>("select count(*)::int n from private.audit_events where action='learning.assignment_submitted'")).rows[0].n,1);
  }finally{await db.close();}
});
test('review and resubmission preserve history, constrain grades and reject stale or superseded reviews',async()=>{
  const {db,assignment}=await fixture();const first=randomUUID(),second=randomUUID();
  try{
    await rpc(db,'assignment_write($1,$2,$3,0,true)',[assignment,first,'First answer']);
    await assert.rejects(rpc(db,'assignment_write($1,$2,$3,1,true)',[assignment,second,'Second answer']),{code:'23514'});
    await asUser(db,3,{aal:'aal2'});
    await assert.rejects(rpc(db,'assignment_review($1,0,$2,101,$3,$4)',[first,'graded','Good response','Initial review']),{code:'22023'});
    await rpc(db,'assignment_review($1,0,$2,null,$3,$4)',[first,'revise','Please explain the second step.','Request clarification']);
    await asUser(db,4);await rpc(db,'assignment_write($1,$2,$3,1,true)',[assignment,second,'Revised explanation']);
    await asUser(db,3,{aal:'aal2'});
    await assert.rejects(rpc(db,'assignment_review($1,1,$2,90,$3,$4)',[first,'graded','Good response','Old submission review']),{code:'40001'});
    await assert.rejects(rpc(db,'assignment_review($1,0,$2,null,$3,$4)',[second,'revise','One more change','Request more changes']),{code:'23514'});
    assert.equal(await rpc(db,'assignment_review($1,0,$2,69,$3,$4)',[second,'graded','Needs improvement','Initial grade']),1);
    await assert.rejects(rpc(db,'assignment_review($1,0,$2,70,$3,$4)',[second,'graded','Recalculated result','Grade correction']),{code:'40001'});
    assert.equal(await rpc(db,'assignment_review($1,1,$2,70,$3,$4)',[second,'graded','Recalculated result','Grade correction']),2);
    await asUser(db,4);const detail=await rpc(db,'assignment_detail($1,true)',[assignment]);assert.equal(detail.submissions.length,2);assert.deepEqual(detail.submissions[0].reviews.map((r:any)=>r.score),[69,70]);
    assert.equal('reason' in detail.submissions[0].reviews[0],false);assert.equal('actor_id' in detail.submissions[0].reviews[0],false);
    await db.exec('reset role');await assert.rejects(db.query('delete from private.learning_submission_reviews where submission_id=$1',[second]),{code:'42501'});
  }finally{await db.close();}
});
test('submission ownership remains private even between learners enrolled in the same offering',async()=>{
  const {db,offering,assignment,enroll}=await fixture();const id=randomUUID();
  try{
    await rpc(db,'assignment_write($1,$2,$3,0,true)',[assignment,id,'Learner four private answer']);
    await db.exec('reset role');await db.query('update public.offerings set capacity=2 where id=$1',[offering.id]);await asUser(db,5);await enroll();
    const detail=await rpc(db,'assignment_detail($1,true)',[assignment]);assert.equal(detail.submissions.length,0);assert.equal(detail.draft,null);
    await assert.rejects(rpc(db,'assignment_submission_read($1,$2)',[assignment,id]),{code:'42501'});
    await assert.rejects(rpc(db,'assignment_write($1,$2,$3,0,true)',[assignment,id,'Learner four private answer']),{code:'40001'});
    await assert.rejects(rpc(db,'assignment_review($1,0,$2,99,$3,$4)',[id,'graded','Self grading attempt','Unauthorized review']),{code:'42501'});
    await assert.rejects(db.query('select * from private.learning_submissions'),{code:'42501'});
    await asUser(db,1,{aal:'aal2'});assert.ok(Array.isArray(await rpc(db,'assignment_queue($1)',[assignment]))); // 2026-11-29: a system administrator now passes every role check.
    await asAnon(db);await assert.rejects(rpc(db,'assignment_detail($1,true)',[assignment]),{code:'42501'});
    await db.exec('reset role');await db.query('delete from auth.sessions where id=$1',[sessionId(4)]);await asUser(db,4);await assert.rejects(rpc(db,'assignment_detail($1,true)',[assignment]),{code:'42501'});
  }finally{await db.close();}
});
test('future and expired windows are enforced by the database; published instructions cannot change',async()=>{
  const {db,offering,assignment,args}=await fixture({from:'2098-01-01'});
  try{
    assert.equal((await rpc(db,'activity_workspace($1,true)',[offering.id])).assignments.length,0);
    await assert.rejects(rpc(db,'assignment_detail($1,true)',[assignment]),{code:'42501'});
    await assert.rejects(rpc(db,'assignment_write($1,$2,$3,0,true)',[assignment,randomUUID(),'Early answer']),{code:'23514'});
    await asUser(db,3,{aal:'aal2'});assert.equal(await rpc(db,'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)',args),assignment);
    const past=randomUUID();await rpc(db,'assignment_publish($1,$2,$3,$4,$5,$6,$7,$8,$9)',[past,offering.id,'Past assignment','A historical fixture only.','2020-01-01','2021-01-01',1,100,70]);
    await asUser(db,4);await assert.rejects(rpc(db,'assignment_write($1,$2,$3,0,true)',[past,randomUUID(),'Late answer']),{code:'23514'});
    await db.exec('reset role');await assert.rejects(db.query("update private.learning_assignments set instructions='Changed instructions' where id=$1",[assignment]),{code:'42501'});
  }finally{await db.close();}
});
test('staff review is scoped, closes new work, and immediately loses access after assignment revocation',async()=>{
  const {db,assignment,offering,trainer}=await fixture();const id=randomUUID();
  try{
    await rpc(db,'assignment_write($1,$2,$3,0,true)',[assignment,id,'Submitted response']);
    await asUser(db,3,{aal:'aal2'});const queue=await rpc(db,'assignment_queue($1)',[assignment]);assert.equal(queue.length,1);assert.equal('body' in queue[0],false);
    assert.equal((await rpc(db,'assignment_submission_read($1,$2)',[assignment,id])).body,'Submitted response');
    await rpc(db,'activity_close($1,$2,$3)',['assignment',assignment,'Close this activity']);
    await asUser(db,2,{aal:'aal2'});
    const backup=await makeTrainer(db,11,{display_name:'Backup fixture trainer'});
    let w=await rpc(db,'training_workspace()');
    await rpc(db,'training_assign_trainer($1,$2,true,$3)',[offering.id,backup.id,w.offerings.find((x:any)=>x.id===offering.id).version]);
    w=await rpc(db,'training_workspace()');const o=w.offerings.find((x:any)=>x.id===offering.id);
    await rpc(db,'training_assign_trainer($1,$2,false,$3)',[offering.id,trainer.id,o.version]);
    await asUser(db,3,{aal:'aal2'});await assert.rejects(rpc(db,'assignment_queue($1)',[assignment]),{code:'42501'});
    await assert.rejects(rpc(db,'assignment_review($1,0,$2,99,$3,$4)',[id,'graded','Good response','Initial review']),{code:'42501'});
  }finally{await db.close();}
});
test('optional feedback is idempotent, bounded, private and independent of enrollment state',async()=>{
  const {db,offering,enrollment}=await fixture();const form=randomUUID();
  try{
    await asUser(db,3,{aal:'aal2'});await rpc(db,'feedback_publish($1,$2,$3,$4,$5,$6)',[form,offering.id,'Experience rating','How would you rate this experience?','2020-01-01','2099-01-01']);
    let view=await rpc(db,'activity_workspace($1,false)',[offering.id]);assert.equal(view.feedback[0].summary.responses,0);assert.equal(view.feedback[0].summary.average,null);
    await asUser(db,4);await assert.rejects(rpc(db,'feedback_submit($1,6)',[form]),{code:'23514'});
    await rpc(db,'feedback_submit($1,4)',[form]);await rpc(db,'feedback_submit($1,4)',[form]);
    await assert.rejects(rpc(db,'feedback_submit($1,5)',[form]),{code:'40001'});
    view=await rpc(db,'activity_workspace($1,true)',[offering.id]);assert.equal(view.feedback[0].own_rating,4);assert.equal(view.feedback[0].summary,null);
    await asUser(db,5);await assert.rejects(rpc(db,'feedback_submit($1,4)',[form]),{code:'42501'});
    await asUser(db,3,{aal:'aal2'});view=await rpc(db,'activity_workspace($1,false)',[offering.id]);assert.deepEqual(view.feedback[0].summary,{responses:1,average:4,distribution:[0,0,0,1,0]});
    assert.equal(JSON.stringify(view.feedback).includes(enrollment),false);
    await rpc(db,'activity_close($1,$2,$3)',['feedback',form,'Close feedback period']);
    await db.exec('reset role');await db.query('update public.offerings set capacity=2 where id=$1',[offering.id]);await asUser(db,5);
    const ctx=await rpc(db,'registration_context($1)',[offering.id]);await rpc(db,'registration_enroll_free($1,$2,$3,$4,true)',[offering.id,ctx.terms_id,ctx.policy.id,'Another learner']);
    await assert.rejects(rpc(db,'feedback_submit($1,3)',[form]),{code:'23514'});
    await asUser(db,4);await rpc(db,'feedback_submit($1,4)',[form]);
    await db.exec('reset role');const e=(await db.query<{status:string;accepted_terms_version_id:string}>('select status,accepted_terms_version_id from public.enrollments where id=$1',[enrollment])).rows[0];assert.equal(e.status,'active');assert.ok(e.accepted_terms_version_id);
    await assert.rejects(db.query('delete from private.learning_feedback_responses where form_id=$1',[form]),{code:'42501'});
  }finally{await db.close();}
});

test('a dual-role learner cannot review their own work and learner mode never exposes a review queue',async()=>{
  const {db,offering,assignment}=await fixture();
  try{
    // Package 10: a trainer can no longer enrol in their own offering, so this models an enrolment that predates the rule (legacy data).
    await db.exec('reset role');await db.query('update public.offerings set capacity=2 where id=$1',[offering.id]);
    await db.query("insert into public.enrollments(learner_id,offering_id,status) values ($1,$2,'active')",[userId(3),offering.id]);await asUser(db,3,{aal:'aal2'});
    const id=randomUUID();await rpc(db,'assignment_write($1,$2,$3,0,true)',[assignment,id,'My own assignment']);
    await assert.rejects(rpc(db,'assignment_review($1,0,$2,100,$3,$4)',[id,'graded','Self approval','Conflict of interest']),{code:'42501'});
    const detail=await rpc(db,'assignment_detail($1,true)',[assignment]);assert.equal(detail.can_edit,false);assert.equal(detail.submissions.length,1);
    const view=await rpc(db,'activity_workspace($1,true)',[offering.id]);assert.equal(view.can_edit,false);
  }finally{await db.close();}
});
