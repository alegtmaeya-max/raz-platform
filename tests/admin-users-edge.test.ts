import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomFillSync} from 'node:crypto';
import {handleAdminUsers,generateTemporaryPassword,type AdminUsersDeps} from '../supabase/functions/_shared/admin-users';

const ID='44444444-4444-4444-8444-444444444444';
const random=(n:number)=>randomFillSync(new Uint8Array(n));
function harness(over:{rpc?:(name:string,args:any)=>any;admin?:Partial<AdminUsersDeps['admin']>}={}){
  const calls:string[]=[];
  const deps:AdminUsersDeps={
    caller:{rpc:async(name,args)=>{calls.push('db:'+name);return over.rpc?.(name,args)??{data:{ok:true,email:args.account_email?String(args.account_email).trim().toLowerCase():args.new_email?String(args.new_email).toLowerCase():undefined},error:null};}},
    admin:{
      createUser:async(a)=>{calls.push('auth:create');return {data:{user:{id:ID}},error:null};},
      updateUserById:async(id,a)=>{calls.push('auth:update:'+Object.keys(a).join(','));return {error:null};},
      deleteUser:async()=>{calls.push('auth:delete');return {error:null};},
      ...over.admin,
    },
    random,
  };
  return {calls,deps};
}
const post=(body:unknown,headers:Record<string,string>={'content-type':'application/json'})=>new Request('http://x/functions/v1/admin-users',{method:'POST',headers,body:typeof body==='string'?body:JSON.stringify(body)});
const json=async(r:Response)=>({status:r.status,body:await r.json() as any,cache:r.headers.get('cache-control')});

test('temporary passwords are strong, readable and always contain a letter and a digit',()=>{
  const seen=new Set<string>();
  for(let i=0;i<500;i++){
    const p=generateTemporaryPassword(random);
    assert.match(p,/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
    assert.match(p,/[A-Za-z]/);assert.match(p,/[2-9]/);assert.doesNotMatch(p,/[01OIl]/);
    assert.ok(p.length>=10);seen.add(p);
  }
  assert.equal(seen.size,500);
  // Even a degenerate random source cannot produce a password without a digit or a letter.
  assert.match(generateTemporaryPassword(n=>new Uint8Array(n).fill(0)),/[2-9]/);
  assert.match(generateTemporaryPassword(n=>new Uint8Array(n).fill(0)),/[A-Za-z]/);
});

test('create: the database approves first, Auth creates a locked account, the database finishes, and the password is returned once',async()=>{
  const {calls,deps}=harness();
  const res=await json(await handleAdminUsers(post({action:'create',email:' New@Example.test ',full_name:'سارة محمد',roles:['trainer']}),deps));
  assert.deepEqual(calls,['db:admin_users_check_create','auth:create','db:admin_users_finish_create']);
  assert.equal(res.status,200);assert.equal(res.body.user_id,ID);assert.equal(res.body.email,'new@example.test');
  assert.match(res.body.temporary_password,/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
  assert.equal(res.cache,'no-store');
});

test('create: a denied caller never reaches Auth; database errors become fixed tokens with no database text',async()=>{
  for(const [code,status,token] of [['42501',403,'db_42501'],['23505',409,'db_23505'],['22023',400,'db_22023'],['PT429',429,'db_PT429'],['XX000',502,'db_unavailable']] as const){
    const {calls,deps}=harness({rpc:()=>({data:null,error:{code,message:'secret detail about user@example.test'}})});
    const res=await json(await handleAdminUsers(post({action:'create',email:'a@example.test',full_name:'سارة محمد',roles:[]}),deps));
    assert.equal(res.status,status);assert.deepEqual(res.body,{error:token});assert.deepEqual(calls,['db:admin_users_check_create']);
  }
});

test('create: when the database cannot finish, the password is withheld and the account id is reported',async()=>{
  const {deps}=harness({rpc:(name)=>name==='admin_users_finish_create'?{data:null,error:{code:'22023'}}:undefined});
  const res=await json(await handleAdminUsers(post({action:'create',email:'a@example.test',full_name:'سارة محمد',roles:[]}),deps));
  assert.equal(res.status,502);assert.deepEqual(res.body,{error:'finish_failed',user_id:ID,reason:'22023'});
  assert.equal('temporary_password' in res.body,false);
});

test('create: an Auth failure is reported without a password; a duplicate email is a conflict',async()=>{
  let h=harness({admin:{createUser:async()=>({data:{user:null},error:{code:'email_exists',status:422}})}});
  assert.deepEqual(await json(await handleAdminUsers(post({action:'create',email:'a@example.test',full_name:'سارة محمد',roles:[]}),h.deps)).then(r=>[r.status,r.body]),[409,{error:'db_23505'}]);
  h=harness({admin:{createUser:async()=>({data:{user:null},error:{code:'unexpected',status:500}})}});
  assert.deepEqual(await json(await handleAdminUsers(post({action:'create',email:'a@example.test',full_name:'سارة محمد',roles:[]}),h.deps)).then(r=>[r.status,r.body]),[502,{error:'auth_failed'}]);
  assert.deepEqual(h.calls,['db:admin_users_check_create']); // the overriding createUser is the one that failed
});

test('set_password: the account is locked in the database before Auth changes the password',async()=>{
  const {calls,deps}=harness();
  const res=await json(await handleAdminUsers(post({action:'set_password',user_id:ID}),deps));
  assert.deepEqual(calls,['db:admin_users_prepare_password','auth:update:password']);
  assert.equal(res.status,200);assert.match(res.body.temporary_password,/^[A-Za-z2-9]{4}-/);
  const denied=harness({rpc:()=>({data:null,error:{code:'42501'}})});
  assert.equal((await json(await handleAdminUsers(post({action:'set_password',user_id:ID}),denied.deps))).status,403);
  assert.deepEqual(denied.calls,['db:admin_users_prepare_password']);
  const broken=harness({admin:{updateUserById:async()=>({error:{code:'x',status:500}})}});
  const failure=await json(await handleAdminUsers(post({action:'set_password',user_id:ID}),broken.deps));
  assert.deepEqual([failure.status,failure.body],[502,{error:'auth_failed'}]);
});

test('set_email: check, then Auth, then the database records the verified change',async()=>{
  const {calls,deps}=harness();
  const res=await json(await handleAdminUsers(post({action:'set_email',user_id:ID,email:'New@Example.test'}),deps));
  assert.deepEqual(calls,['db:admin_users_check_email','auth:update:email,email_confirm','db:admin_users_finish_email']);
  assert.equal(res.body.email,'new@example.test');
});

test('set_status: disabling ends access in the database then bans; enabling lifts the ban then the database',async()=>{
  let h=harness();
  assert.equal((await json(await handleAdminUsers(post({action:'set_status',user_id:ID,enabled:false,reason:'مخالفة السياسة'}),h.deps))).status,200);
  assert.deepEqual(h.calls,['db:admin_users_check_status','db:admin_set_account_status','auth:update:ban_duration']);
  h=harness();
  await handleAdminUsers(post({action:'set_status',user_id:ID,enabled:true,reason:'عودة الموظف'}),h.deps);
  assert.deepEqual(h.calls,['db:admin_users_check_status','auth:update:ban_duration','db:admin_set_account_status']);
  h=harness({rpc:(n)=>n==='admin_users_check_status'?{data:null,error:{code:'23514'}}:undefined});
  assert.deepEqual(await json(await handleAdminUsers(post({action:'set_status',user_id:ID,enabled:false,reason:'سبب كافٍ'}),h.deps)).then(r=>[r.status,r.body]),[409,{error:'db_23514'}]);
  assert.deepEqual(h.calls,['db:admin_users_check_status']);
});

test('malformed requests are rejected before anything is called',async()=>{
  const {calls,deps}=harness();
  const bad:any[]=[
    post('{'),post([]),post('null'),post({action:'nope',user_id:ID}),post({action:'set_password'}),post({action:'set_password',user_id:'x'}),
    post({action:'create',email:'a@example.test',full_name:'سارة',roles:['Bad Role']}),post({action:'create',email:5,full_name:'سارة',roles:[]}),
    post({action:'set_status',user_id:ID,enabled:'yes',reason:'سبب كافٍ'}),post({action:'set_status',user_id:ID}),
    post({action:'set_email',user_id:ID}),post('x'.repeat(5000)),
  ];
  for(const request of bad)assert.ok([400,413].includes((await handleAdminUsers(request,deps)).status));
  assert.equal((await handleAdminUsers(new Request('http://x',{method:'GET'}),deps)).status,405);
  assert.equal((await handleAdminUsers(post({action:'set_password',user_id:ID},{'content-type':'text/plain'}),deps)).status,415);
  assert.deepEqual(calls,[]);
});

test('archive: the database stops the account first, then Auth bans it; unarchive restores the database first and lifts the ban',async()=>{
  const a=harness();
  const archived=await json(await handleAdminUsers(post({action:'archive',user_id:ID,reason:'Left the program'}),a.deps));
  assert.deepEqual(a.calls,['db:admin_user_archive','auth:update:ban_duration']);
  assert.equal(archived.status,200);assert.equal(archived.body.archived,true);
  const b=harness();
  const back=await json(await handleAdminUsers(post({action:'unarchive',user_id:ID}),b.deps));
  assert.deepEqual(b.calls,['db:admin_user_unarchive','auth:update:ban_duration']);
  assert.equal(back.body.archived,false);
  // A refused database step never reaches Auth.
  const c=harness({rpc:()=>({data:null,error:{code:'23514',message:'detail'}})});
  assert.equal((await json(await handleAdminUsers(post({action:'archive',user_id:ID}),c.deps))).status,409);
  assert.deepEqual(c.calls,['db:admin_user_archive']);
  // The ban failing is reported, and repeating the request is safe because the database step is idempotent.
  const d=harness({admin:{updateUserById:async()=>({error:{code:'x'}})}});
  assert.equal((await json(await handleAdminUsers(post({action:'archive',user_id:ID}),d.deps))).body.error,'ban_failed');
  const e=harness({admin:{updateUserById:async()=>({error:{code:'x'}})}});
  assert.equal((await json(await handleAdminUsers(post({action:'unarchive',user_id:ID}),e.deps))).body.error,'unban_failed');
});

test('delete: approve and disable, ban, remove the data in one step, and only then delete the Auth user',async()=>{
  const {calls,deps}=harness({rpc:(name)=>name==='admin_user_delete_prepare'?{data:{state:'prepared'},error:null}:{data:{state:'data_removed'},error:null}});
  const res=await json(await handleAdminUsers(post({action:'delete',user_id:ID,reason:'Created by mistake'}),deps));
  assert.deepEqual(calls,['db:admin_user_delete_prepare','auth:update:ban_duration','db:admin_user_delete_data','auth:delete']);
  assert.equal(res.status,200);assert.equal(res.body.deleted,true);assert.equal(res.cache,'no-store');
});

test('delete: an account with activity is refused before anything changes anywhere',async()=>{
  const {calls,deps}=harness({rpc:()=>({data:null,error:{code:'23514',message:'Account has activity; archive it instead'}})});
  const res=await json(await handleAdminUsers(post({action:'delete',user_id:ID}),deps));
  assert.equal(res.status,409);assert.equal(res.body.error,'db_23514');
  assert.deepEqual(calls,['db:admin_user_delete_prepare']);
});

test('delete: when the ban fails nothing is removed; when the data step fails the account stays disabled and banned',async()=>{
  const prepared=(name:string)=>name==='admin_user_delete_prepare'?{data:{state:'prepared'},error:null}:undefined;
  const a=harness({rpc:prepared,admin:{updateUserById:async()=>({error:{code:'x'}})}});
  assert.equal((await json(await handleAdminUsers(post({action:'delete',user_id:ID}),a.deps))).body.error,'ban_failed');
  assert.deepEqual(a.calls,['db:admin_user_delete_prepare']);
  const b=harness({rpc:(name)=>name==='admin_user_delete_prepare'?{data:{state:'prepared'},error:null}:{data:null,error:{code:'XX000',message:'secret'}}});
  const res=await json(await handleAdminUsers(post({action:'delete',user_id:ID}),b.deps));
  assert.equal(res.status,502);assert.equal(res.body.error,'db_unavailable');
  assert.ok(!b.calls.includes('auth:delete'));
});

test('delete: when the Auth delete fails the data is already gone, and repeating the request resumes at the Auth step only',async()=>{
  const failing=harness({rpc:(name)=>name==='admin_user_delete_prepare'?{data:{state:'prepared'},error:null}:{data:{state:'data_removed'},error:null},admin:{deleteUser:async()=>({error:{code:'unexpected_failure',status:500}})}});
  const res=await json(await handleAdminUsers(post({action:'delete',user_id:ID}),failing.deps));
  assert.equal(res.status,502);assert.equal(res.body.error,'auth_delete_failed');
  // Retry: the database says the data is already removed, so neither the ban nor the data step runs again.
  const retry=harness({rpc:()=>({data:{state:'data_removed'},error:null})});
  const again=await json(await handleAdminUsers(post({action:'delete',user_id:ID}),retry.deps));
  assert.deepEqual(retry.calls,['db:admin_user_delete_prepare','auth:delete']);
  assert.equal(again.status,200);
  // An Auth user that is already gone counts as done.
  const gone=harness({rpc:()=>({data:{state:'data_removed'},error:null}),admin:{deleteUser:async()=>({error:{code:'user_not_found',status:404}})}});
  assert.equal((await json(await handleAdminUsers(post({action:'delete',user_id:ID}),gone.deps))).status,200);
});

test('delete, archive and unarchive need a valid account id',async()=>{
  for(const action of ['delete','archive','unarchive']){
    const {calls,deps}=harness();
    assert.equal((await json(await handleAdminUsers(post({action,user_id:'not-an-id'}),deps))).status,400);
    assert.deepEqual(calls,[]);
  }
});
