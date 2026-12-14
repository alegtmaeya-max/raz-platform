import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asUser,asAnon,userId} from './helpers/database';
import {productFixture,productRpc} from './helpers/product';

// Synthetic, ended offering with a 1-hour session; the offering terms the learner accepted require 80% attendance.
async function endedFixture() {
  const fixture=await productFixture();
  const {db,offering,session}=fixture;
  const enrollment=await fixture.enroll();
  await db.exec('reset role');
  await db.query("update private.training_sessions set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T10:00:00Z' where id=$1",[session.id]);
  await db.query("alter table public.offerings disable trigger user");
  await db.query("update public.offerings set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T13:00:00Z',registration_opens_at='2019-12-01T00:00:00Z',registration_closes_at='2019-12-31T00:00:00Z' where id=$1",[offering.id]);
  await db.query("alter table public.offerings enable trigger user");
  const start=Date.parse('2020-01-01T09:00:00Z')/1000;
  let version=0;
  const attend=async(seconds:number)=>{
    await asUser(db,3,{aal:'aal2'});
    const saved=await productRpc(db,'learning_attendance_save($1,$2,$3,$4,$5)',[enrollment,session.id,JSON.stringify([{start,end:start+seconds}]),version,'Reviewed manual attendance']);
    version+=1;return saved;
  };
  const eligibility=async()=>{
    await asUser(db,2,{aal:'aal2'});
    const rows=await productRpc(db,'certificate_candidates($1)',[offering.id]);
    return rows.find((r:any)=>r.enrollment_id===enrollment).eligibility;
  };
  const saveRule=async(scope:string,target:string|null,bps:number,assessments=false,assignments=false)=>{
    await asUser(db,2,{aal:'aal2'});
    return productRpc(db,'certificate_rule_save($1,$2,$3,$4,$5,$6)',[scope,target,bps,assessments,assignments,'Approved rule for isolated fixture']);
  };
  const asOwner=async<T>(work:()=>Promise<T>)=>{await db.exec('reset role');return work();};
  const addAssessment=(n:number)=>asOwner(async()=>(await db.query<{id:string}>(
    "insert into private.learning_assessments(offering_id,title,instructions,questions,duration_minutes,max_attempts,pass_bps,available_from,available_until,created_by) values($1,$2,'',$3,10,3,5000,'2019-01-01','2030-01-01',$4) returning id",
    [offering.id,`Assessment ${n}`,JSON.stringify([{prompt:'q',options:['a','b'],answer:0}]),userId(2)])).rows[0].id);
  const attempt=(assessment:string,number:number,passed:boolean)=>asOwner(()=>db.query(
    "insert into private.learning_attempts(assessment_id,enrollment_id,attempt_number,started_at,deadline,status,answers,correct_count,total_count,passed,submitted_at) values($1,$2,$3,'2019-12-31T09:00:00Z','2019-12-31T09:10:00Z','submitted','[0]',$4,1,$5,'2019-12-31T09:05:00Z')",
    [assessment,enrollment,number,passed?1:0,passed]));
  const addAssignment=(n:number)=>asOwner(async()=>(await db.query<{id:string}>(
    "insert into private.learning_assignments(id,offering_id,title,instructions,available_from,due_at,max_submissions,max_score,pass_score,created_by) values(gen_random_uuid(),$1,$2,'Write a short report.','2019-01-01','2030-01-01',2,100,60,$3) returning id",
    [offering.id,`Assignment ${n}`,userId(2)])).rows[0].id);
  const submission=(assignment:string,number:number)=>asOwner(async()=>(await db.query<{id:string}>(
    "insert into private.learning_submissions(id,assignment_id,enrollment_id,attempt_number,body) values(gen_random_uuid(),$1,$2,$3,'My answer') returning id",[assignment,enrollment,number])).rows[0].id);
  const review=(sub:string,version:number,decision:'graded'|'revise',score:number|null)=>asOwner(()=>db.query(
    "insert into private.learning_submission_reviews(submission_id,version,decision,score,comment,reason,actor_id) values($1,$2,$3,$4,'Reviewed work','Reviewed in fixture',$5)",[sub,version,decision,score,userId(3)]));
  return {...fixture,enrollment,attend,eligibility,saveRule,addAssessment,attempt,addAssignment,submission,review};
}

test('without any saved rule the built-in 75% applies, but the stricter threshold the learner accepted still wins',async()=>{
  const f=await endedFixture();
  try{
    await f.attend(3000); // 83.3%
    let e=await f.eligibility();
    assert.equal(e.rule.scope,'built_in');assert.equal(e.rule.min_attendance_bps,7500);
    assert.equal(e.terms_threshold_bps,8000);assert.equal(e.attendance_threshold_bps,8000);
    assert.equal(e.eligible,true);assert.equal(e.assessments_total,0);assert.equal(e.assignments_total,0);
    await f.attend(2800); // 77.8%: above the built-in 75% but below the 80% in the accepted terms
    e=await f.eligibility();
    assert.equal(e.meets_attendance,false);assert.equal(e.eligible,false);
  }finally{await f.db.close();}
});

test('offering rule beats course rule beats default rule; each save is a new version; a rule can raise the bar but never lower the accepted terms',async()=>{
  const f=await endedFixture();
  try{
    await f.attend(3300); // 91.7%
    const first=await f.saveRule('default',null,9500);
    assert.equal(first.version,1);
    let e=await f.eligibility();
    assert.equal(e.rule.scope,'default');assert.equal(e.attendance_threshold_bps,9500);assert.equal(e.eligible,false);
    await f.saveRule('course',f.course.id,9000);
    e=await f.eligibility();
    assert.equal(e.rule.scope,'course');assert.equal(e.attendance_threshold_bps,9000);assert.equal(e.eligible,true);
    await f.saveRule('offering',f.offering.id,9500);
    e=await f.eligibility();
    assert.equal(e.rule.scope,'offering');assert.equal(e.rule.version,1);assert.equal(e.eligible,false);
    const second=await f.saveRule('offering',f.offering.id,5000);
    assert.equal(second.version,2);
    e=await f.eligibility();
    assert.equal(e.rule.version,2);assert.equal(e.min_attendance_bps,undefined);
    assert.equal(e.attendance_threshold_bps,8000); // 50% rule cannot go below the 80% the learner accepted
    assert.equal(e.eligible,true);
    // The other scopes kept their own counters.
    assert.equal((await f.saveRule('default',null,9000)).version,2);
    assert.equal((await f.saveRule('course',f.course.id,8000)).version,2);
  }finally{await f.db.close();}
});

test('requiring assessments means every assessment of the offering has a passed submitted attempt',async()=>{
  const f=await endedFixture();
  try{
    await f.attend(3600);
    await f.saveRule('offering',f.offering.id,7500,true,false);
    // Nothing to pass yet: the requirement is met vacuously and the counts show it.
    let e=await f.eligibility();
    assert.equal(e.assessments_total,0);assert.equal(e.meets_assessments,true);assert.equal(e.eligible,true);
    const one=await f.addAssessment(1),two=await f.addAssessment(2);
    e=await f.eligibility();
    assert.equal(e.assessments_total,2);assert.equal(e.assessments_passed,0);assert.equal(e.meets_assessments,false);assert.equal(e.eligible,false);
    await f.attempt(one,1,false);
    e=await f.eligibility();assert.equal(e.assessments_passed,0,'a failed attempt does not count');
    await f.attempt(one,2,true);
    e=await f.eligibility();assert.equal(e.assessments_passed,1);assert.equal(e.eligible,false);
    await f.attempt(two,1,true);
    e=await f.eligibility();assert.equal(e.assessments_passed,2);assert.equal(e.meets_assessments,true);assert.equal(e.eligible,true);
    // The same data does not matter when the rule does not ask for assessments.
    await f.saveRule('offering',f.offering.id,7500,false,false);
    e=await f.eligibility();assert.equal(e.eligible,true);assert.equal(e.assessments_total,2);
  }finally{await f.db.close();}
});

test('requiring assignments means every assignment has a submission whose latest review is graded at or above the pass score',async()=>{
  const f=await endedFixture();
  try{
    await f.attend(3600);
    await f.saveRule('course',f.course.id,7500,false,true);
    const a=await f.addAssignment(1),b=await f.addAssignment(2);
    let e=await f.eligibility();
    assert.equal(e.rule.scope,'course');assert.equal(e.assignments_total,2);assert.equal(e.eligible,false);
    const sa=await f.submission(a,1);
    e=await f.eligibility();assert.equal(e.assignments_passed,0,'submitted but not reviewed');
    await f.review(sa,1,'revise',null);
    e=await f.eligibility();assert.equal(e.assignments_passed,0,'asked to revise');
    await f.review(sa,2,'graded',40);
    e=await f.eligibility();assert.equal(e.assignments_passed,0,'graded below the pass score of 60');
    await f.review(sa,3,'graded',75);
    e=await f.eligibility();assert.equal(e.assignments_passed,1);assert.equal(e.eligible,false);
    const sb1=await f.submission(b,1);await f.review(sb1,1,'graded',30);
    let sb2=await f.submission(b,2);await f.review(sb2,1,'graded',90);
    e=await f.eligibility();assert.equal(e.assignments_passed,2,'the best attempt counts');assert.equal(e.eligible,true);
    // The latest review of a submission decides, not the best one.
    await f.review(sb2,2,'graded',10);
    e=await f.eligibility();assert.equal(e.assignments_passed,1);assert.equal(e.eligible,false);
  }finally{await f.db.close();}
});

test('a rule never changes an issued certificate: it keeps the eligibility it was issued with, and only a new issue is held to the new rule',async()=>{
  const f=await endedFixture();
  try{
    await f.attend(3600);
    await asUser(f.db,2,{aal:'aal2'});
    const cert=await productRpc(f.db,'certificate_issue($1,$2)',[f.enrollment,'Completion reviewed against saved terms']);
    const stored=async()=>{
      await f.db.exec('reset role');
      return (await f.db.query<any>('select snapshot,status from private.certificates where id=$1',[cert.id])).rows[0];
    };
    const before=await stored();
    assert.equal(before.snapshot.eligibility.rule.scope,'built_in');assert.equal(before.snapshot.eligibility.eligible,true);
    // A much stricter rule and an assessment the learner never took.
    await asUser(f.db,2,{aal:'aal2'});
    await f.saveRule('default',null,10000,true,true);
    await f.addAssessment(1);await f.addAssignment(1);
    const now=await f.eligibility();
    assert.equal(now.eligible,false);
    const after=await stored();
    assert.deepEqual(after.snapshot,before.snapshot);assert.equal(after.status,'issued');
    await asUser(f.db,2,{aal:'aal2'});
    const again=await productRpc(f.db,'certificate_issue($1,$2)',[f.enrollment,'Completion reviewed against saved terms']);
    assert.equal(again.replayed,true);assert.equal(again.id,cert.id);
    // After a revocation, a new certificate must satisfy the rule in force now.
    await productRpc(f.db,'certificate_revoke($1,$2)',[cert.id,'Revoked to test the new rule']);
    await assert.rejects(productRpc(f.db,'certificate_issue($1,$2)',[f.enrollment,'Completion reviewed against saved terms']),{code:'23514'});
  }finally{await f.db.close();}
});

test('rules need the certificates.issue permission, validate input, are audited and cannot be edited or deleted',async()=>{
  const f=await endedFixture();
  try{
    await asUser(f.db,2,{aal:'aal2'});
    const ok=['certificate_rule_save($1,$2,$3,$4,$5,$6)',['default',null,8000,false,false,'Approved rule for isolated fixture']] as const;
    for(const user of [3,4,5]){
      await asUser(f.db,user,{aal:'aal2'});
      await assert.rejects(productRpc(f.db,ok[0],[...ok[1]]),/denied/,`save ${user}`);
      await assert.rejects(productRpc(f.db,'certificate_rules_read()',[]),/denied/,`read ${user}`);
    }
    await asAnon(f.db);
    await assert.rejects(productRpc(f.db,ok[0],[...ok[1]]),/permission denied/);
    await assert.rejects(productRpc(f.db,'certificate_rules_read()',[]),/permission denied/);
    await asUser(f.db,2,{aal:'aal2'});
    const bad:unknown[][]=[
      ['everything',null,8000,false,false],['default',null,4999,false,false],['default',null,10001,false,false],['default',null,null,false,false],
      ['default',null,8000,null,false],['default',null,8000,false,null],['course',null,8000,false,false],['offering',null,8000,false,false],
      ['course','00000000-0000-4000-8000-000000000000',8000,false,false],['offering','00000000-0000-4000-8000-000000000000',8000,false,false],
    ];
    for(const args of bad) await assert.rejects(productRpc(f.db,'certificate_rule_save($1,$2,$3,$4,$5,$6)',[...args,'Approved rule for isolated fixture']),{code:'22023'},JSON.stringify(args));
    await assert.rejects(productRpc(f.db,'certificate_rule_save($1,$2,$3,$4,$5,$6)',['default',null,8000,false,false,'x'.repeat(501)]),{code:'22023'});
    await f.saveRule('default',null,9000,true,false);
    await f.saveRule('course',f.course.id,8500,false,true);
    await f.saveRule('offering',f.offering.id,9500);
    const read=await productRpc(f.db,'certificate_rules_read()',[]);
    assert.equal(read.built_in.min_attendance_bps,7500);
    assert.equal(read.default.min_attendance_bps,9000);assert.equal(read.default.require_assessments,true);
    assert.equal(read.courses.length,1);assert.equal(read.courses[0].course_id,f.course.id);assert.equal(read.courses[0].require_assignments,true);
    assert.equal(read.offerings.length,1);assert.equal(read.offerings[0].offering_id,f.offering.id);assert.equal(read.offerings[0].version,1);
    await f.db.exec('reset role');
    const audit=await f.db.query<any>("select details from private.audit_events where action='certificate.rule_saved' order by created_at,id");
    assert.equal(audit.rows.length,3);assert.deepEqual(audit.rows.map((r:any)=>r.details.scope),['default','course','offering']);
    await assert.rejects(f.db.query("update private.certificate_rule_versions set min_attendance_bps=5000"),{code:'42501'});
    await assert.rejects(f.db.query('delete from private.certificate_rule_versions'),{code:'42501'});
    await assert.rejects(f.db.query('truncate private.certificate_rule_versions'),{code:'42501'});
    // The offering page heading shows the rule in force.
    await asUser(f.db,2,{aal:'aal2'});
    const info=await productRpc(f.db,'certificate_offering_info($1)',[f.offering.id]);
    assert.equal(info.rule.scope,'offering');assert.equal(info.rule.min_attendance_bps,9500);
  }finally{await f.db.close();}
});
