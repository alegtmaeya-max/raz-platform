import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDatabase,createUser,asUser,asAnon,userId,sessionId} from './helpers/database';
import {productRpc as rpc} from './helpers/product';

const ADMIN={aal:'aal2' as const};
async function fixture(){
  const db=await createDatabase();
  for(let n=1;n<=7;n++)await createUser(db,n,{mfa:true});
  await db.query('select private.bootstrap_first_admin($1,$2)',[userId(1),'Isolated users fixture']);
  return db;
}
const setRole=(db:any,n:number,role:string,on=true)=>rpc(db,'admin_set_role($1,$2,$3,$4)',[userId(n),role,on,null]);
const audit=async(db:any,action:string)=>{await db.exec('reset role');return (await db.query(`select actor_id,target_user_id,reason,details::text d from private.audit_events where action=$1 order by created_at`,[action])).rows as any[];};
const newSession=async(db:any,n:number,id:string)=>{await db.exec('reset role');await db.query('insert into auth.sessions(id,user_id,aal) values($1,$2,$3)',[id,userId(n),'aal1']);};
const SESSION2='00000000-0000-4000-8000-0000000000a1';

test('app-metadata flags new accounts; user-supplied metadata cannot',async()=>{
  const db=await fixture();
  try{
    await db.exec('reset role');
    const u1='11111111-1111-4111-8111-111111111111',u2='22222222-2222-4222-8222-222222222222';
    await db.query(`insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,encrypted_password,raw_user_meta_data) values($1,'new1@example.test',now(),'{"raz_temp_password":"true"}','hash-a','{"full_name":"اسم جديد"}')`,[u1]);
    await db.query(`insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,'new2@example.test',now(),'{"raz_temp_password":"true"}')`,[u2]);
    const rows=(await db.query<any>('select user_id,must_change_password m,password_marker is not null has_marker from private.access_subjects where user_id in ($1,$2) order by user_id',[u1,u2])).rows;
    assert.deepEqual(rows.map(r=>[r.m,r.has_marker]),[[true,true],[false,false]]);
    assert.equal((await db.query<any>('select full_name from public.profiles where id=$1',[u1])).rows[0].full_name,'اسم جديد');
  }finally{await db.close();}
});

test('a flagged account is refused everywhere until the password really changes',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    await setRole(db,5,'support');
    const prepared=await rpc(db,'admin_users_prepare_password($1)',[userId(5)]);
    assert.equal(prepared.email,'fixture5@example.test');
    // The old session is ended; a fresh sign-in works for Auth but not for the application.
    await asUser(db,5);
    assert.equal((await rpc(db,'access_context()')).session_valid,false);
    await newSession(db,5,SESSION2);
    await asUser(db,5,{session:SESSION2});
    const ctx=await rpc(db,'access_context()');
    assert.equal(ctx.must_change_password,true);assert.equal(ctx.session_valid,true);
    assert.deepEqual(ctx.roles,[]);assert.deepEqual(ctx.permissions,[]);assert.equal(ctx.staff_verified,false);
    await assert.rejects(rpc(db,'support_list($1)',[true]),/required|denied/i);
    await assert.rejects(rpc(db,'admin_users_search()'),/denied/);
    await assert.rejects(rpc(db,'staff_attention()'),/denied|required/i);
    // Calling the function without changing the password proves nothing.
    await assert.rejects(rpc(db,'account_password_changed()'),/has not changed/);
    await db.exec('reset role');
    await db.query(`update auth.users set encrypted_password='hash-changed-by-user' where id=$1`,[userId(5)]);
    await asUser(db,5,{session:SESSION2});
    await rpc(db,'account_password_changed()');
    const after=await rpc(db,'access_context()');
    assert.equal(after.must_change_password,false);assert.deepEqual(after.roles,['support']);
    assert.ok(await rpc(db,'support_list($1)',[true]));
    assert.equal((await audit(db,'account.password_changed')).length,1);
    assert.equal((await audit(db,'users.password_set')).length,1);
    assert.ok(!(await audit(db,'users.password_set'))[0].d.includes('hash'));
    // Idempotent once cleared.
    await rpc(db,'account_password_changed()');
    await asAnon(db);await assert.rejects(rpc(db,'account_password_changed()'),/permission denied/);
  }finally{await db.close();}
});

test('password and email changes need users.manage, a target the caller may manage, and are never self-service',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    await setRole(db,2,'system_admin');
    const viewer=await rpc(db,'role_save($1,$2,$3,$4,true,null)',[null,'مشاهد','',['users.view']]);
    const manager=await rpc(db,'role_save($1,$2,$3,$4,true,null)',[null,'مدير مستخدمين','',['users.view','users.manage']]);
    await setRole(db,3,viewer.name);await setRole(db,4,manager.name);
    await setRole(db,5,'training_admin');await setRole(db,6,'finance');
    // Viewer: can read, cannot change.
    await asUser(db,3);
    assert.ok(await rpc(db,'admin_users_search()'));
    await assert.rejects(rpc(db,'admin_users_prepare_password($1)',[userId(7)]),/denied/);
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['a@example.test','اسم صحيح',[]]),/denied/);
    // Manager: can reset a plain trainee, not itself, not an administrator, not someone with permissions it lacks.
    await asUser(db,4);
    await rpc(db,'admin_users_prepare_password($1)',[userId(7)]);
    await assert.rejects(rpc(db,'admin_users_prepare_password($1)',[userId(4)]),/own account/);
    await assert.rejects(rpc(db,'admin_users_prepare_password($1)',[userId(1)]),/Only a system administrator/);
    await assert.rejects(rpc(db,'admin_users_prepare_password($1)',[userId(5)]),/permissions you do not hold/);
    await assert.rejects(rpc(db,'admin_users_prepare_password($1)',[userId(6)]),/permissions you do not hold/);
    await assert.rejects(rpc(db,'admin_users_check_email($1,$2)',[userId(1),'x@example.test']),/Only a system administrator/);
    await assert.rejects(rpc(db,'admin_users_prepare_password($1)',['99999999-9999-4999-8999-999999999999']),/Account unavailable/);
    // A system administrator may reset a manager but not themselves.
    await asUser(db,2,ADMIN);
    await rpc(db,'admin_users_prepare_password($1)',[userId(5)]);
    await assert.rejects(rpc(db,'admin_users_prepare_password($1)',[userId(2)]),/own account/);
    await asUser(db,6);await assert.rejects(rpc(db,'admin_users_prepare_password($1)',[userId(7)]),/denied/);
    await asAnon(db);await assert.rejects(rpc(db,'admin_users_prepare_password($1)',[userId(7)]),/permission denied/);
  }finally{await db.close();}
});

test('creating an account checks the email, the name and the roles, then finishes only for a fresh flagged account',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    await setRole(db,2,'training_admin');
    const ok=await rpc(db,'admin_users_check_create($1,$2,$3)',['  New.Person@Example.test ','سارة محمد',['trainer']]);
    assert.equal(ok.email,'new.person@example.test');
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['not-an-email','سارة محمد',[]]),/Invalid email/);
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['fixture3@example.test','سارة محمد',[]]),/already registered/);
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['FIXTURE3@example.test','سارة محمد',[]]),/already registered/);
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['a@example.test','س',[]]),/Invalid name/);
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['a@example.test','<b>x</b>',[]]),/Invalid name/);
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['a@example.test','سارة محمد',['nope']]),/Invalid roles/);
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['a@example.test','سارة محمد',['trainer','trainer']]),/Invalid roles/);
    // A training administrator cannot create an administrator or a role beyond their own permissions.
    await asUser(db,2);
    await assert.rejects(rpc(db,'admin_users_check_create($1,$2,$3)',['a@example.test','سارة محمد',['system_admin']]),/denied|Only a system/);
    await asUser(db,1,ADMIN);
    const created='33333333-3333-4333-8333-333333333333';
    await db.exec('reset role');
    await db.query(`insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,encrypted_password) values($1,'new.person@example.test',now(),'{"raz_temp_password":"true"}','hash-temp')`,[created]);
    await asUser(db,1,ADMIN);
    await rpc(db,'admin_users_finish_create($1,$2,$3)',[created,'سارة محمد',['trainer']]);
    await db.exec('reset role');
    assert.equal((await db.query<any>('select full_name from public.profiles where id=$1',[created])).rows[0].full_name,'سارة محمد');
    assert.deepEqual((await db.query<any>('select role_name,grant_reason from private.staff_role_grants where user_id=$1',[created])).rows,[{role_name:'trainer',grant_reason:null}]);
    assert.equal((await audit(db,'users.create')).length,1);
    // Auth may write the app metadata after the row exists: the account is flagged then, and finish still works.
    const late='44444444-4444-4444-8444-444444444444';
    await db.exec('reset role');
    await db.query(`insert into auth.users(id,email,email_confirmed_at,encrypted_password) values($1,'late.person@example.test',now(),'hash-late')`,[late]);
    assert.equal((await db.query<any>('select must_change_password from private.access_subjects where user_id=$1',[late])).rows[0].must_change_password,false);
    await db.query(`update auth.users set raw_app_meta_data='{"raz_temp_password":"true"}' where id=$1`,[late]);
    const flagged=(await db.query<any>('select must_change_password,password_marker from private.access_subjects where user_id=$1',[late])).rows[0];
    assert.equal(flagged.must_change_password,true);assert.ok(flagged.password_marker);
    await asUser(db,1,ADMIN);
    await rpc(db,'admin_users_finish_create($1,$2,$3)',[late,'حساب متأخر',[]]);
    // An established account (older than the creation window) can never be flagged this way.
    await db.exec('reset role');
    await db.query(`update private.access_subjects set created_at=now()-interval '1 hour',must_change_password=false where user_id=$1`,[userId(3)]);
    await db.query(`update auth.users set raw_app_meta_data='{"raz_temp_password":"true"}' where id=$1`,[userId(3)]);
    assert.equal((await db.query<any>('select must_change_password from private.access_subjects where user_id=$1',[userId(3)])).rows[0].must_change_password,false);
    // Not repeatable, and not usable on an existing account.
    await asUser(db,1,ADMIN);
    await assert.rejects(rpc(db,'admin_users_finish_create($1,$2,$3)',[created,'اسم آخر',[]]),/Account unavailable/);
    await assert.rejects(rpc(db,'admin_users_finish_create($1,$2,$3)',[userId(3),'اسم آخر',['system_admin']]),/Account unavailable/);
    // The new account holds the role but cannot act until the password changes.
    await db.exec('reset role');
    await db.query(`insert into auth.sessions(id,user_id,aal) values($1,$2,'aal1')`,[SESSION2,created]);
    await db.query(`select set_config('request.jwt.claims',$1,false)`,[JSON.stringify({sub:created,role:'authenticated',aal:'aal1',session_id:SESSION2})]);
    await db.exec('set role authenticated');
    const ctx=await rpc(db,'access_context()');
    assert.equal(ctx.must_change_password,true);assert.deepEqual(ctx.roles,[]);
  }finally{await db.close();}
});

test('a flagged administrator does not count as an available administrator, and nobody disables themselves',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    await setRole(db,2,'system_admin');
    await rpc(db,'admin_users_prepare_password($1)',[userId(2)]);
    await db.exec('reset role');
    assert.deepEqual((await db.query<any>('select * from private.eligible_system_administrators()')).rows.map((r:any)=>r.eligible_system_administrators),[userId(1)]);
    await asUser(db,1,ADMIN);
    await assert.rejects(rpc(db,'admin_users_check_status($1,false)',[userId(1)]),/own account/);
    assert.ok(await rpc(db,'admin_users_check_status($1,false)',[userId(2)])); // the caller stays available, so this is allowed
    assert.ok(await rpc(db,'admin_users_check_status($1,false)',[userId(5)]));
    await assert.rejects(rpc(db,'admin_users_check_status($1,null)',[userId(5)]),/unavailable/);
  }finally{await db.close();}
});

test('the email change is verified against Auth before it is audited',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    await assert.rejects(rpc(db,'admin_users_check_email($1,$2)',[userId(4),'fixture5@example.test']),/already registered/);
    await assert.rejects(rpc(db,'admin_users_check_email($1,$2)',[userId(4),'FIXTURE4@example.test']),/unchanged/);
    const ok=await rpc(db,'admin_users_check_email($1,$2)',[userId(4),' Changed@Example.test']);
    assert.equal(ok.email,'changed@example.test');
    await assert.rejects(rpc(db,'admin_users_finish_email($1,$2)',[userId(4),'changed@example.test']),/was not changed/);
    await db.exec('reset role');
    await db.query(`update auth.users set email='changed@example.test' where id=$1`,[userId(4)]);
    await asUser(db,1,ADMIN);
    await rpc(db,'admin_users_finish_email($1,$2)',[userId(4),'changed@example.test']);
    assert.equal((await audit(db,'users.email_change')).length,1);
    await rpc(db,'admin_users_set_name($1,$2)',[userId(4),'  اسم   جديد ']);
    await rpc(db,'admin_users_set_name($1,$2)',[userId(4),'اسم جديد']);
    assert.equal((await audit(db,'users.name_change')).length,1);
  }finally{await db.close();}
});

test('the user list filters, searches, pages and shows details; the trainee export is audited and limited',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    await setRole(db,2,'training_admin');await setRole(db,3,'trainer');
    await db.exec('reset role');
    await db.query(`update public.profiles set full_name=case id when $1 then 'أحمد المدرب' when $2 then 'منى المتدربة' else full_name end`,[userId(3),userId(4)]);
    await db.query(`update private.access_subjects set status='disabled',status_reason='اختبار' where user_id=$1`,[userId(7)]);
    await asUser(db,1,ADMIN);
    const all=await rpc(db,'admin_users_search()');
    assert.equal(all.total,7);assert.equal(all.users.length,7);
    const staff=await rpc(db,'admin_users_search($1,$2)',['','staff']);
    assert.deepEqual(staff.users.map((u:any)=>u.user_id).sort(),[userId(1),userId(2),userId(3)].sort());
    assert.equal((await rpc(db,'admin_users_search($1,$2)',['','trainee'])).total,4);
    assert.equal((await rpc(db,'admin_users_search($1,$2)',['','trainer'])).total,1);
    assert.equal((await rpc(db,'admin_users_search($1,$2,$3)',['','all','training_admin'])).total,1);
    assert.equal((await rpc(db,'admin_users_search($1,$2,$3,$4)',['','trainee','','disabled'])).total,1);
    assert.equal((await rpc(db,'admin_users_search($1)',['منى'])).total,1);
    assert.equal((await rpc(db,'admin_users_search($1)',['FIXTURE5@'])).total,1);
    assert.equal((await rpc(db,'admin_users_search($1)',['%'])).total,0); // wildcard is literal
    const page2=await rpc(db,'admin_users_search($1,$2,$3,$4,$5,$6)',['','all','','all',2,3]);
    assert.equal(page2.users.length,3);assert.equal(page2.page,2);
    await assert.rejects(rpc(db,'admin_users_search($1,$2)',['','bogus']),/Invalid/);
    await assert.rejects(rpc(db,'admin_users_search($1,$2,$3,$4,$5,$6)',['','all','','all',1,500]),/Invalid/);
    const detail=await rpc(db,'admin_users_detail($1)',[userId(3)]);
    assert.equal(detail.user.full_name,'أحمد المدرب');assert.deepEqual(detail.roles.map((r:any)=>r.name),['trainer']);
    assert.deepEqual(detail.enrollments,[]);
    await assert.rejects(rpc(db,'admin_users_detail($1)',['99999999-9999-4999-8999-999999999999']),/unavailable/);
    // Export: trainees only, audited, limited.
    const rows=(await db.query<any>('select * from public.admin_trainees_export()')).rows;
    assert.equal(rows.length,4);assert.ok(rows.every((r:any)=>!['fixture1@example.test','fixture2@example.test','fixture3@example.test'].includes(r.email)));
    assert.equal((await audit(db,'users.export')).length,1);
    for(let i=0;i<4;i++)await db.query('select * from public.admin_trainees_export($1,$2)',['','active']);
    await assert.rejects(db.query('select * from public.admin_trainees_export()'),/temporarily limited/);
    // Without users.view nothing is readable.
    await asUser(db,4);
    await assert.rejects(rpc(db,'admin_users_search()'),/denied/);
    await assert.rejects(rpc(db,'admin_users_detail($1)',[userId(3)]),/denied/);
    await assert.rejects(db.query('select * from public.admin_trainees_export()'),/denied/);
  }finally{await db.close();}
});
