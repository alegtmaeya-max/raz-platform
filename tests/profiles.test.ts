import {test} from 'node:test';
import type {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {asUser,asAnon,userId} from './helpers/database';
import {productFixture,productRpc as rpc} from './helpers/product';

// Isolated structural fixture only: users 1 admin, 2 training admin, 3 assigned trainer, 4 learner, 5 plain account. No real accounts or data.
const ADMIN={aal:'aal2' as const};
async function privileged<T>(db:PGlite,work:()=>Promise<T>){
  const user=(await db.query<any>('select current_user u')).rows[0].u;
  const claims=(await db.query<any>("select current_setting('request.jwt.claims',true) c")).rows[0].c;
  await db.exec('reset role');
  try{return await work();}finally{if(claims)await db.query("select set_config('request.jwt.claims',$1,false)",[claims]);if(user!=='postgres')await db.exec(`set role ${user}`);}
}
const read=(db:PGlite)=>rpc<any>(db,'profile_read()');
const update=(db:PGlite,name:string,phone:string|null)=>rpc<any>(db,'profile_update($1,$2)',[name,phone]);
const submit=(db:PGlite,name:string,specialty:string,bio:string)=>rpc<any>(db,'trainer_profile_submit($1,$2,$3)',[name,specialty,bio]);
const review=(db:PGlite,id:string,approve:boolean,reason:string|null=null)=>rpc<any>(db,'trainer_profile_review($1,$2,$3)',[id,approve,reason]);
const queue=(db:PGlite)=>rpc<any>(db,'trainer_profile_queue()');
const publicTrainers=async(db:PGlite)=>{await asAnon(db);return (await rpc<any>(db,"training_public_course('product-course')")).trainers;};
const audits=(db:PGlite,action:string)=>privileged(db,async()=>(await db.query<any>('select actor_id,target_user_id,reason,details from private.audit_events where action=$1 order by created_at,id',[action])).rows);

test('everyone reads only their own profile, with the right sections for their role',async()=>{
  const {db}=await productFixture();
  try{
    await asUser(db,4);
    const learner=await read(db);
    assert.equal(learner.user.user_id,userId(4));assert.equal(learner.user.email,'fixture4@example.test');
    assert.deepEqual(learner.roles,[]);assert.equal(learner.is_staff,false);assert.equal(learner.trainer,null);assert.deepEqual(learner.recent_actions,[]);
    assert.deepEqual(Object.keys(learner.learner).sort(),['active','cancelled','certificates','completed']);

    await asUser(db,3,ADMIN);
    const trainer=await read(db);
    assert.equal(trainer.user.user_id,userId(3));
    assert.deepEqual(trainer.roles.map((r:any)=>r.name),['trainer']);
    assert.ok(trainer.roles[0].label&&trainer.roles[0].description);
    assert.ok(trainer.permissions.some((p:any)=>p.key==='trainer.portal'&&p.label));
    assert.equal(trainer.trainer.assigned_offerings,1);assert.equal(trainer.trainer.profile.status,'approved');
    assert.equal(trainer.trainer.pending,null);

    await asUser(db,2,ADMIN);
    const staff=await read(db);
    assert.equal(staff.trainer,null);assert.equal(staff.is_staff,true);
    assert.ok(staff.permissions.some((p:any)=>p.key==='training.manage'));
    assert.ok(staff.recent_actions.length<=10);
    assert.ok(staff.recent_actions.every((a:any)=>a.action));

    await asAnon(db);
    await assert.rejects(read(db),/permission denied/);
    // Another user's data never appears in anyone's result.
    await asUser(db,5);
    const other=await read(db);
    assert.equal(other.user.user_id,userId(5));assert.equal(other.user.email,'fixture5@example.test');
  }finally{await db.close();}
});

test('recent actions are the user\'s own only, at most ten, newest first',async()=>{
  const {db}=await productFixture();
  try{
    await asUser(db,2,ADMIN);
    for(let i=0;i<12;i++)await privileged(db,()=>db.query("select set_config('request.jwt.claims',current_setting('request.jwt.claims'),false)"));
    const mine=(await read(db)).recent_actions;
    assert.ok(mine.length>0&&mine.length<=10);
    const times=mine.map((a:any)=>Date.parse(a.created_at));
    assert.deepEqual([...times].sort((a,b)=>b-a),times);
    const ownCount=await privileged(db,async()=>Number((await db.query<any>('select count(*) c from private.audit_events where actor_id=$1',[userId(2)])).rows[0].c));
    assert.ok(mine.length<=ownCount);
    // The learner has none even though others acted on their account.
    await asUser(db,4);assert.deepEqual((await read(db)).recent_actions,[]);
  }finally{await db.close();}
});

test('phone formats are normalised to +9665XXXXXXXX and anything else is refused',async()=>{
  const {db}=await productFixture();
  try{
    await asUser(db,4);
    for(const input of ['0512345678','512345678','+966512345678','05 1234 5678','٠٥١٢٣٤٥٦٧٨','051-234-5678']){
      const saved=await update(db,'Learner Name',input);
      assert.equal(saved.phone,'+966512345678',input);
      assert.equal((await read(db)).user.phone,'+966512345678');
    }
    for(const bad of ['0412345678','12345','+966412345678','+9665123456789','abc','0512345678x','+971512345678'])
      await assert.rejects(update(db,'Learner Name',bad),/Invalid phone/,bad);
    assert.equal((await update(db,'Learner Name','')).phone,null);
    assert.equal((await update(db,'Learner Name',null)).phone,null);
    assert.equal((await read(db)).user.phone,null);
  }finally{await db.close();}
});

test('name rules, no direct writes, audit lists changed fields only and never a phone value',async()=>{
  const {db}=await productFixture();
  try{
    await asUser(db,4);
    for(const bad of ['','  ','ab','  a  ','x'.repeat(101),null as any])await assert.rejects(update(db,bad,null),/Invalid name/);
    const saved=await update(db,'  سارة   الأحمد  ','0555000111');
    assert.equal(saved.full_name,'سارة الأحمد');assert.deepEqual(saved.changed.sort(),['full_name','phone']);
    assert.equal((await update(db,'x'.repeat(100),'0555000111')).full_name.length,100);
    // Same values again: nothing changes, nothing audited.
    const before=(await audits(db,'profile.updated')).length;
    assert.deepEqual((await update(db,'x'.repeat(100),'+966555000111')).changed,[]);
    assert.equal((await audits(db,'profile.updated')).length,before);
    const rows=await audits(db,'profile.updated');
    const last=rows[rows.length-1];
    assert.equal(last.actor_id,userId(4));assert.equal(last.target_user_id,userId(4));
    assert.deepEqual(last.details.changed_fields,['full_name']);
    const dump=JSON.stringify(rows);
    assert.ok(!dump.includes('555000111')&&!dump.includes('0555'));
    // No direct column write is left for authenticated users.
    await asUser(db,4);
    await assert.rejects(db.query("update public.profiles set full_name='Direct write' where id=$1",[userId(4)]),/permission denied/);
    await assert.rejects(db.query("update public.profiles set phone='+966500000000' where id=$1",[userId(4)]),/permission denied/);
    // Another user's profile cannot be touched through the function either: it only ever edits the caller.
    await asUser(db,5);await update(db,'Other Person',null);
    assert.equal((await privileged(db,async()=>(await db.query<any>('select full_name from public.profiles where id=$1',[userId(4)])).rows[0].full_name)),'x'.repeat(100));
    await asAnon(db);await assert.rejects(update(db,'Anon name',null),/permission denied/);
  }finally{await db.close();}
});

test('a disabled account or one that must change its password cannot edit its profile',async()=>{
  const {db}=await productFixture();
  try{
    await privileged(db,()=>db.query("update private.access_subjects set must_change_password=true where user_id=$1",[userId(5)]));
    await asUser(db,5);await assert.rejects(update(db,'Blocked Change',null),/Account unavailable/);
    await assert.rejects(read(db),/Account unavailable/);
    await privileged(db,()=>db.query("update private.access_subjects set must_change_password=false,status='disabled' where user_id=$1",[userId(5)]));
    await asUser(db,5);
    await assert.rejects(update(db,'Blocked Change',null),/Account unavailable/);
    await assert.rejects(read(db),/Account unavailable/);
  }finally{await db.close();}
});

test('editing the account name never changes the trainer\'s public name; staff edits still follow',async()=>{
  const {db,trainer}=await productFixture();
  try{
    assert.equal((await publicTrainers(db))[0].display_name,'Test trainer');
    await asUser(db,3,ADMIN);
    await update(db,'Trainer Renamed',null);
    assert.equal((await publicTrainers(db))[0].display_name,'Test trainer');
    const stored=await privileged(db,async()=>(await db.query<any>('select display_name,version from private.training_trainers where id=$1',[trainer.id])).rows[0]);
    assert.equal(stored.display_name,'Test trainer');assert.equal(stored.version,trainer.version);
    // A staff-side rename (outside the profile function) keeps the earlier behaviour.
    await privileged(db,()=>db.query("update public.profiles set full_name='Renamed By Staff' where id=$1",[userId(3)]));
    assert.equal((await publicTrainers(db))[0].display_name,'Renamed By Staff');
  }finally{await db.close();}
});

test('a trainer submits a revision; the public page keeps the approved version until approval, then shows the new one',async()=>{
  const {db,trainer}=await productFixture();
  try{
    const before=(await publicTrainers(db))[0];
    await asUser(db,3,ADMIN);
    const sent=await submit(db,'  د. خالد   المدرب ','إدارة الجودة','نبذة جديدة عن المدرب');
    assert.equal(sent.replaced,false);
    const mine=await read(db);
    assert.equal(mine.trainer.profile.status,'pending');
    assert.equal(mine.trainer.pending.display_name,'د. خالد المدرب');
    assert.equal(mine.trainer.profile.display_name,'Test trainer');
    const pub=(await publicTrainers(db))[0];
    assert.equal(pub.display_name,before.display_name);assert.equal(pub.bio,before.bio);assert.equal(pub.specialty,before.specialty);

    await asUser(db,2,ADMIN);
    const q=await queue(db);
    assert.equal(q.total,1);assert.equal(q.rows[0].current.display_name,'Test trainer');assert.equal(q.rows[0].proposed.display_name,'د. خالد المدرب');
    assert.equal(q.rows[0].user_id,userId(3));
    const approved=await review(db,q.rows[0].id,true);
    assert.equal(approved.status,'approved');assert.equal(approved.version,trainer.version+1);
    const after=(await publicTrainers(db))[0];
    assert.equal(after.display_name,'د. خالد المدرب');assert.equal(after.specialty,'إدارة الجودة');assert.equal(after.bio,'نبذة جديدة عن المدرب');
    await asUser(db,2,ADMIN);
    assert.equal((await queue(db)).total,0);
    await asUser(db,3,ADMIN);
    const done=await read(db);assert.equal(done.trainer.profile.status,'approved');assert.equal(done.trainer.pending,null);
    const approvals=await audits(db,'trainer_profile.approved');
    assert.equal(approvals.length,1);assert.equal(approvals[0].actor_id,userId(2));assert.equal(approvals[0].target_user_id,userId(3));
    assert.deepEqual(approvals[0].details.changed_fields.sort(),['bio','display_name','specialty']);
    assert.equal((await audits(db,'trainer_profile.submitted')).length,1);
  }finally{await db.close();}
});

test('only one pending revision per trainer: a new submission supersedes the old one and history is kept',async()=>{
  const {db,trainer}=await productFixture();
  try{
    await asUser(db,3,ADMIN);
    const first=await submit(db,'First Draft','Spec','Bio one');
    const second=await submit(db,'Second Draft','Spec','Bio two');
    assert.equal(second.replaced,true);assert.notEqual(second.id,first.id);
    const rows=await privileged(db,async()=>(await db.query<any>('select id,status from private.trainer_profile_revisions where trainer_id=$1 order by submitted_at,id',[trainer.id])).rows);
    assert.deepEqual(rows.map((r:any)=>r.status),['superseded','pending']);
    assert.equal(rows[0].id,first.id);
    await assert.rejects(privileged(db,()=>db.query("insert into private.trainer_profile_revisions(trainer_id,display_name,submitted_by) values($1,'Third',$2)",[trainer.id,userId(3)])),/duplicate key|unique/);
    // History is never deleted or edited.
    await assert.rejects(privileged(db,()=>db.query('delete from private.trainer_profile_revisions where id=$1',[first.id])),/history/);
    await assert.rejects(privileged(db,()=>db.query("update private.trainer_profile_revisions set bio='x' where id=$1",[second.id])),/fixed/);
    await assert.rejects(privileged(db,()=>db.query("update private.trainer_profile_revisions set status='approved',reviewed_by=$2,reviewed_at=now() where id=$1",[first.id,userId(2)])),/already decided/);
    await assert.rejects(privileged(db,()=>db.query('truncate private.trainer_profile_revisions')),/history/);
    // Only the second one can be reviewed.
    await asUser(db,2,ADMIN);
    await assert.rejects(review(db,first.id,true),/already decided/);
    assert.equal((await queue(db)).total,1);
    assert.equal((await review(db,second.id,true)).status,'approved');
  }finally{await db.close();}
});

test('validation: lengths, no change, and who may submit',async()=>{
  const {db}=await productFixture();
  try{
    await asUser(db,3,ADMIN);
    await assert.rejects(submit(db,'a','','' ),/Invalid trainer profile/);
    await assert.rejects(submit(db,'Name ok','x'.repeat(301),''),/Invalid trainer profile/);
    await assert.rejects(submit(db,'Name ok','','x'.repeat(4001)),/Invalid trainer profile/);
    await assert.rejects(submit(db,'Test trainer','',''),/No changes to submit/);
    assert.equal((await submit(db,'x'.repeat(160),'x'.repeat(300),'x'.repeat(4000))).replaced,false);
    for(const n of [2,4,5]){await asUser(db,n,n===2?ADMIN:{});await assert.rejects(submit(db,'Not A Trainer','',''),/denied/);}
    await asAnon(db);await assert.rejects(submit(db,'Anon Trainer','',''),/permission denied/);
  }finally{await db.close();}
});

test('returning a revision needs a reason; the trainer sees it, the public page is unchanged, and a resubmission replaces it',async()=>{
  const {db,trainer}=await productFixture();
  try{
    await asUser(db,3,ADMIN);
    const sent=await submit(db,'Needs Work','Spec','Bio');
    await asUser(db,2,ADMIN);
    for(const bad of [null,'','  ','ab'])await assert.rejects(review(db,sent.id,false,bad),/Reason must contain/);
    assert.equal((await queue(db)).total,1);
    assert.equal((await review(db,sent.id,false,'  الاسم يحتاج إلى مراجعة  ')).status,'returned');
    assert.equal((await publicTrainers(db))[0].display_name,'Test trainer');
    await asUser(db,3,ADMIN);
    const view=await read(db);
    assert.equal(view.trainer.profile.status,'returned');assert.equal(view.trainer.returned.reason,'الاسم يحتاج إلى مراجعة');assert.equal(view.trainer.pending,null);
    const again=await submit(db,'Fixed Name','Spec','Bio');
    assert.equal(again.replaced,false);
    assert.equal((await read(db)).trainer.profile.status,'pending');
    const stored=await privileged(db,async()=>(await db.query<any>('select status,review_reason from private.trainer_profile_revisions where trainer_id=$1 order by submitted_at,id',[trainer.id])).rows);
    assert.deepEqual(stored.map((r:any)=>r.status),['returned','pending']);
    const returns=await audits(db,'trainer_profile.returned');
    assert.equal(returns.length,1);assert.equal(returns[0].reason,'الاسم يحتاج إلى مراجعة');
  }finally{await db.close();}
});

test('two reviewers: one approval, the second is rejected clearly and nothing is applied twice',async()=>{
  const {db,trainer}=await productFixture();
  try{
    await asUser(db,3,ADMIN);
    const sent=await submit(db,'Race Name','Spec','Bio');
    await asUser(db,1,ADMIN);
    assert.equal((await review(db,sent.id,true)).version,trainer.version+1);
    await asUser(db,2,ADMIN);
    await assert.rejects(review(db,sent.id,true),/Revision already decided/);
    await assert.rejects(review(db,sent.id,false,'Late return'),/Revision already decided/);
    assert.equal((await audits(db,'trainer_profile.approved')).length,1);assert.equal((await audits(db,'trainer_profile.returned')).length,0);
    const version=await privileged(db,async()=>(await db.query<any>('select version from private.training_trainers where id=$1',[trainer.id])).rows[0].version);
    assert.equal(version,trainer.version+1);
    await assert.rejects(review(db,'00000000-0000-4000-8000-0000000000ff',true),/Revision unavailable/);
    await assert.rejects(review(db,null as any,true),/Invalid review/);
  }finally{await db.close();}
});

test('review is limited to trainers.assign or training.manage: a support-only role, the trainer and learners cannot',async()=>{
  const {db}=await productFixture();
  try{
    await asUser(db,1,ADMIN);
    await rpc(db,'admin_set_role($1,$2,true,$3)',[userId(5),'support','Isolated support-only reviewer check']);
    await privileged(db,()=>db.query("insert into auth.mfa_factors(id,user_id,factor_type,status) values('40000000-0000-4000-8000-0000000000a5',$1,'totp','verified') on conflict do nothing",[userId(5)]));
    await privileged(db,()=>db.query("update auth.sessions set aal='aal2',factor_id='40000000-0000-4000-8000-0000000000a5' where user_id=$1",[userId(5)]));
    await asUser(db,3,ADMIN);
    const sent=await submit(db,'Pending Review','Spec','Bio');
    for(const n of [3,4,5]){
      await asUser(db,n,n===4?{}:ADMIN);
      await assert.rejects(review(db,sent.id,true),/denied/);
      await assert.rejects(queue(db),/denied/);
    }
    await asAnon(db);await assert.rejects(queue(db),/permission denied/);
    // Support staff see no pending count in the attention card; reviewers do.
    await asUser(db,5,ADMIN);
    assert.equal((await rpc<any>(db,'staff_attention()')).trainer_profiles,0);
    await asUser(db,2,ADMIN);
    assert.equal((await rpc<any>(db,'staff_attention()')).trainer_profiles,1);
    // The pending revision is untouched by the refused attempts.
    assert.equal((await queue(db)).total,1);
  }finally{await db.close();}
});

test('queue pages by (submitted_at, id) with a cursor and validates its inputs',async()=>{
  const {db,trainer}=await productFixture();
  try{
    // Extra trainers so there is more than one pending revision at once.
    await asUser(db,1,ADMIN);
    for(const n of [4,5])await rpc(db,'admin_set_role($1,$2,true,$3)',[userId(n),'trainer','Isolated extra trainer']);
    for(const n of [3,4,5]){
      await privileged(db,()=>db.query("insert into auth.mfa_factors(id,user_id,factor_type,status) values($2,$1,'totp','verified') on conflict do nothing",[userId(n),`40000000-0000-4000-8000-0000000000b${n}`]));
      await privileged(db,()=>db.query("update auth.sessions set aal='aal2',factor_id=$2 where user_id=$1",[userId(n),`40000000-0000-4000-8000-0000000000b${n}`]));
      await asUser(db,n,ADMIN);await submit(db,`Queue Trainer ${n}`,'Spec','Bio');
    }
    await asUser(db,2,ADMIN);
    const first=await rpc<any>(db,'trainer_profile_queue(null,null,2)');
    assert.equal(first.total,3);assert.equal(first.rows.length,2);assert.ok(first.next);
    const second=await rpc<any>(db,'trainer_profile_queue($1,$2,2)',[first.next.submitted_at,first.next.id]);
    assert.equal(second.rows.length,1);assert.equal(second.next,null);
    const ids=[...first.rows,...second.rows].map((r:any)=>r.id);
    assert.equal(new Set(ids).size,3);
    for(const bad of ['trainer_profile_queue(null,null,0)','trainer_profile_queue(null,null,51)',"trainer_profile_queue(now(),null,5)","trainer_profile_queue(null,'00000000-0000-4000-8000-0000000000ff',5)"])
      await assert.rejects(rpc(db,bad),/Invalid page/);
    void trainer;
  }finally{await db.close();}
});

test('an issued certificate keeps the name it was issued with after the user edits their name',async()=>{
  const fixture=await productFixture();const {db,offering,session}=fixture;
  try{
    const enrollment=await fixture.enroll();
    await privileged(db,async()=>{
      await db.query("update private.training_sessions set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T10:00:00Z' where id=$1",[session.id]);
      await db.query("alter table public.offerings disable trigger user");
      await db.query("update public.offerings set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T13:00:00Z',registration_opens_at='2019-12-01T00:00:00Z',registration_closes_at='2019-12-31T00:00:00Z' where id=$1",[offering.id]);
      await db.query("alter table public.offerings enable trigger user");
    });
    const start=Date.parse('2020-01-01T09:00:00Z')/1000;
    await asUser(db,3,ADMIN);
    await rpc(db,'learning_attendance_save($1,$2,$3,$4,$5)',[enrollment,session.id,JSON.stringify([{start,end:start+3600}]),0,'Reviewed manual attendance']);
    await asUser(db,2,ADMIN);
    await rpc(db,'certificate_issue($1,$2)',[enrollment,'Completion reviewed against saved terms']);
    await asUser(db,4);
    assert.equal((await rpc<any>(db,'certificate_mine()'))[0].snapshot.learner_name,'Test learner');
    const view=await read(db);assert.equal(view.learner.certificates,1);assert.equal(view.learner.active+view.learner.completed,1);
    await update(db,'اسم جديد للمتدرب','0500000000');
    assert.equal((await read(db)).user.full_name,'اسم جديد للمتدرب');
    assert.equal((await rpc<any>(db,'certificate_mine()'))[0].snapshot.learner_name,'Test learner');
  }finally{await db.close();}
});

test('the admin user page shows the contact phone and the state of the trainer profile',async()=>{
  const {db}=await productFixture();
  try{
    await asUser(db,3,ADMIN);
    await update(db,'Trainer Phone',' 0544332211');
    await asUser(db,1,ADMIN);
    let detail=await rpc<any>(db,'admin_users_detail($1)',[userId(3)]);
    assert.equal(detail.user.contact_phone,'+966544332211');assert.equal(detail.trainer.profile_status,'approved');
    await asUser(db,3,ADMIN);const sent=await submit(db,'Status Name','Spec','Bio');
    await asUser(db,1,ADMIN);
    assert.equal((await rpc<any>(db,'admin_users_detail($1)',[userId(3)])).trainer.profile_status,'pending');
    await review(db,sent.id,false,'Needs another look');
    assert.equal((await rpc<any>(db,'admin_users_detail($1)',[userId(3)])).trainer.profile_status,'returned');
    await asUser(db,4);await assert.rejects(rpc(db,'admin_users_detail($1)',[userId(3)]),/denied/);
    void detail;
  }finally{await db.close();}
});
