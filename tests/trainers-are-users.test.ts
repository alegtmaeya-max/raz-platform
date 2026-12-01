import {test} from 'node:test';
import type {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {createDatabase,createUser,asUser,userId} from './helpers/database';
import {productRpc as rpc} from './helpers/product';

const ADMIN={aal:'aal2' as const};
const MIGRATION='20261201100000_trainers_are_users.sql';

async function fixture(){
  const db=await createDatabase();
  for(let n=1;n<=5;n++)await createUser(db,n,{mfa:true});
  await db.query('select private.bootstrap_first_admin($1,$2)',[userId(1),'Isolated trainers fixture']);
  await db.exec('reset role');
  await db.query("update public.profiles set full_name=$2 where id=$1",[userId(3),'Salma Trainer']);
  await asUser(db,1,ADMIN);
  return db;
}
const setRole=(db:PGlite,n:number,role:string,on=true)=>rpc(db,'admin_set_role($1,$2,$3,$4)',[userId(n),role,on,null]);
const profile=async(db:PGlite,n:number)=>(await db.query<any>('select id,display_name,bio,specialty,active,version,user_id from private.training_trainers where user_id=$1',[userId(n)])).rows[0];
async function privileged<T>(db:PGlite,work:()=>Promise<T>){const user=(await db.query<any>('select current_user u')).rows[0].u,claims=(await db.query<any>("select current_setting('request.jwt.claims',true) c")).rows[0].c;
  await db.exec('reset role');try{return await work();}finally{if(claims)await db.query("select set_config('request.jwt.claims',$1,false)",[claims]);if(user!=='postgres')await db.exec(`set role ${user}`);}}

test('granting the trainer role creates the profile from the account name; revoking deactivates it; re-granting reuses it',async()=>{
  const db=await fixture();
  try{
    assert.equal(await privileged(db,()=>profile(db,3)),undefined);
    await setRole(db,3,'trainer');
    const created=await privileged(db,()=>profile(db,3));
    assert.equal(created.display_name,'Salma Trainer');
    assert.equal(created.active,true);
    assert.equal(created.bio,'');
    await setRole(db,3,'trainer',false);
    const off=await privileged(db,()=>profile(db,3));
    assert.equal(off.active,false);
    assert.equal(off.id,created.id);
    assert.ok(off.version>created.version);
    await setRole(db,3,'trainer',true);
    const again=await privileged(db,()=>profile(db,3));
    assert.equal(again.id,created.id);
    assert.equal(again.active,true);
    // A role other than trainer never creates a profile.
    await setRole(db,4,'support');
    assert.equal(await privileged(db,()=>profile(db,4)),undefined);
    // Revoking a role that was never held changes nothing.
    await setRole(db,5,'trainer',false);
    assert.equal(await privileged(db,()=>profile(db,5)),undefined);
  }finally{await db.close();}
});

test('the profile name follows the account name, and an account without a usable name falls back to the email prefix',async()=>{
  const db=await fixture();
  try{
    await setRole(db,3,'trainer');
    await privileged(db,()=>db.query("update public.profiles set full_name=$2 where id=$1",[userId(3),'Salma Renamed']));
    assert.equal((await privileged(db,()=>profile(db,3))).display_name,'Salma Renamed');
    await privileged(db,()=>db.query("update public.profiles set full_name='' where id=$1",[userId(3)]));
    assert.equal((await privileged(db,()=>profile(db,3))).display_name,'fixture3');
    await privileged(db,()=>db.query("update public.profiles set full_name='' where id=$1",[userId(4)]));
    await setRole(db,4,'trainer');
    assert.equal((await privileged(db,()=>profile(db,4))).display_name,'fixture4');
  }finally{await db.close();}
});

test('trainer profiles must belong to an account',async()=>{
  const db=await fixture();
  try{
    await db.exec('reset role');
    await assert.rejects(db.query("insert into private.training_trainers(display_name) values('No account')"),{code:'23502'});
    await asUser(db,1,ADMIN);
    // The assignment function can no longer create one either: a profile for an account without the role is refused.
    await assert.rejects(rpc(db,'training_save($1,$2,0,$3)',['trainer',JSON.stringify({display_name:'Direct',bio:'',specialty:'',user_id:userId(4),active:true}),'Approved isolated trainer fixture']),{message:/Linked account requires active verified trainer role/});
    await setRole(db,4,'trainer');
    await assert.rejects(rpc(db,'training_save($1,$2,0,$3)',['trainer',JSON.stringify({display_name:'Duplicate',bio:'',specialty:'',user_id:userId(4),active:true}),'Approved isolated trainer fixture']),{code:'23505'});
  }finally{await db.close();}
});

test('role revocation and profile deactivation leave assignments and records untouched',async()=>{
  const db=await fixture();
  try{
    const reason='Approved isolated trainer fixture reason';
    await setRole(db,3,'trainer');
    await asUser(db,1,ADMIN);
    const save=(entity:string,payload:object,version=0)=>rpc(db,'training_save($1,$2,$3,$4)',[entity,JSON.stringify(payload),version,reason]);
    const category=await save('category',{name:'Trainer users',slug:'trainer-users',description:'',active:true});
    const course=await save('course',{slug:'trainer-users-course',title:'Trainer users course',summary:'Fixture for trainer profiles that follow accounts.',outcomes:['Keep history'],audience:'Staff',prerequisites:'',category_id:category.id});
    let offering=await save('offering',{course_id:course.id,starts_at:'2099-02-10T09:00:00Z',ends_at:'2099-02-10T13:00:00Z',registration_opens_at:'2099-02-01T00:00:00Z',registration_closes_at:'2099-02-09T23:00:00Z',delivery_mode:'online',location:'',price_halalas:0,capacity:20,attendance_threshold_bps:8000,completion_requirements:'Attend at least 80 percent.'});
    await save('session',{offering_id:offering.id,title:'Session',starts_at:'2099-02-10T09:00:00Z',ends_at:'2099-02-10T11:00:00Z',active:true});
    const trainer=await privileged(db,()=>profile(db,3));
    offering=await rpc(db,'training_assign_trainer($1,$2,true,$3,$4)',[offering.id,trainer.id,(await rpc(db,'training_workspace()')).offerings.find((o:any)=>o.id===offering.id).version,reason]);
    const snapshot=async()=>privileged(db,async()=>({
      assignments:(await db.query<any>('select offering_id,trainer_id,active from private.training_assignments order by 1,2')).rows,
      scope:(await db.query<any>('select offering_id,trainer_id,revoked_at is null as open from private.offering_trainers order by 1,2')).rows,
    }));
    const before=await snapshot();
    assert.equal(before.assignments.length,1);
    // A draft offering has no live publication to protect, so the role can be revoked.
    await asUser(db,1,ADMIN);
    await setRole(db,3,'trainer',false);
    const off=await privileged(db,()=>profile(db,3));
    assert.equal(off.active,false);
    assert.deepEqual(await snapshot(),before);
  }finally{await db.close();}
});

test('the biography and specialty are saved with users.manage, with a version check and an audit entry that holds no text',async()=>{
  const db=await fixture();
  try{
    await setRole(db,3,'trainer');
    await setRole(db,2,'training_admin');
    const created=await privileged(db,()=>profile(db,3));
    await asUser(db,1,ADMIN);
    const saved=await rpc(db,'trainer_profile_save($1,$2,$3,$4)',[userId(3),'  Twenty years of facilitation. ','Leadership',created.version]);
    assert.equal(saved.version,created.version+1);
    const row=await privileged(db,()=>profile(db,3));
    assert.equal(row.bio,'Twenty years of facilitation.');
    assert.equal(row.specialty,'Leadership');
    // The user page loads the profile version through admin_users_detail.
    await asUser(db,1,ADMIN);
    assert.equal((await rpc(db,'admin_users_detail($1)',[userId(3)])).trainer.version,row.version);
    await asUser(db,1,ADMIN);
    // Unchanged content neither bumps the version nor writes audit.
    const same=await rpc(db,'trainer_profile_save($1,$2,$3,$4)',[userId(3),'Twenty years of facilitation.','Leadership',saved.version]);
    assert.equal(same.version,saved.version);
    // A stale version is refused.
    await assert.rejects(rpc(db,'trainer_profile_save($1,$2,$3,$4)',[userId(3),'Other','Leadership',created.version]),{code:'40001'});
    // Bounds.
    await assert.rejects(rpc(db,'trainer_profile_save($1,$2,$3,$4)',[userId(3),'x'.repeat(4001),'',saved.version]),{code:'22023'});
    await assert.rejects(rpc(db,'trainer_profile_save($1,$2,$3,$4)',[userId(3),'',  'x'.repeat(301),saved.version]),{code:'22023'});
    // An account without a profile.
    await assert.rejects(rpc(db,'trainer_profile_save($1,$2,$3,$4)',[userId(5),'','',1]),{code:'22023'});
    // A training administrator does not hold users.manage.
    await asUser(db,2,ADMIN);
    await assert.rejects(rpc(db,'trainer_profile_save($1,$2,$3,$4)',[userId(3),'Hijack','x',saved.version]),{code:'42501'});
    const audit=await privileged(db,async()=>(await db.query<any>("select action,target_user_id,reason,details::text d from private.audit_events where action='trainer.profile_update'")).rows);
    assert.equal(audit.length,1);
    assert.equal(audit[0].target_user_id,userId(3));
    assert.doesNotMatch(audit[0].d,/facilitation|Leadership/);
    assert.match(audit[0].d,/bio/);
  }finally{await db.close();}
});

test('the migration gives existing trainer-role accounts a profile, and stops if a profile has no account',async()=>{
  const db=await createDatabase({beforeMigration:async(client,file)=>{
    if(file!==MIGRATION)return;
    await createUser(client,1,{mfa:true});await createUser(client,3,{mfa:true});
    await client.query("update public.profiles set full_name='Existing Trainer' where id=$1",[userId(3)]);
    await client.query("insert into private.staff_role_grants(user_id,role_name,granted_by,grant_reason) values($1,'trainer',$2,'seed')",[userId(3),userId(1)]);
  }});
  try{
    const row=await profile(db,3);
    assert.equal(row.display_name,'Existing Trainer');
    assert.equal(row.active,true);
  }finally{await db.close();}
  await assert.rejects(createDatabase({beforeMigration:async(client,file)=>{
    if(file===MIGRATION)await client.query("insert into private.training_trainers(display_name) values('Orphan profile')");
  }}),{message:/without an account/});
});
