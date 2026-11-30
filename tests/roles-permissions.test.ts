import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {createDatabase,createUser,asUser,asAnon,userId} from './helpers/database';
import {productRpc as rpc} from './helpers/product';
import {PERMISSIONS,PERMISSION_KEYS} from '../src/lib/access/permissions';
import {parseRoleForm,parseRoles} from '../src/lib/access/roles';
import {hasPermission,parseAccessContext,staffAccessDecision,validRoleChangeInput,type AccessContext} from '../src/lib/access/types';

async function fixture(){
  const db=await createDatabase();
  for(let n=1;n<=6;n++)await createUser(db,n,{mfa:true});
  await db.query('select private.bootstrap_first_admin($1,$2)',[userId(1),'Isolated roles fixture']);
  return db;
}
const setRole=(db:any,n:number,role:string,on=true,note:string|null='')=>rpc(db,'admin_set_role($1,$2,$3,$4)',[userId(n),role,on,note]);
const perms=async(db:any,n:number)=>(await db.query('select private.effective_permissions($1) p',[userId(n)])).rows[0].p as string[];
const ADMIN={aal:'aal2' as const};

test('the permission list in the code mirrors the database catalog and every key is enforced by a function',async()=>{
  const db=await fixture();
  try{
    await db.exec('reset role');
    const rows=(await db.query<any>('select key,group_key,label_ar,description_ar,sort_order from private.permission_catalog order by sort_order')).rows;
    assert.deepEqual(rows.map((r:any)=>[r.key,r.group_key,r.label_ar,r.description_ar]),PERMISSIONS.map(p=>[p.key,p.group,p.label,p.description]));
    assert.deepEqual(rows.map((r:any)=>r.sort_order),PERMISSIONS.map((_,i)=>(i+1)*10));
    // A key nobody checks would silently grant nothing: every key must appear in some function body.
    for(const key of PERMISSION_KEYS){
      const used=(await db.query<any>("select count(*)::int n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='private' and p.proname<>'effective_permissions' and p.prosrc like $1",[`%'${key}'%`])).rows[0].n;
      assert.ok(used>0,`${key} is not enforced anywhere`);
    }
    // And every key the SQL checks exists (a typo would deny everyone, including administrators).
    const literals=new Set<string>();
    for(const file of readdirSync('supabase/migrations')){
      const text=readFileSync(`supabase/migrations/${file}`,'utf8');
      for(const m of text.matchAll(/(?:has_permission|lock_admin_mutation|lock_training_mutation)\('([a-z]+\.[a-z_]+)'\)/g))literals.add(m[1]);
    }
    for(const key of literals)assert.ok((PERMISSION_KEYS as readonly string[]).includes(key),`unknown permission ${key}`);
    // Role-name checks remain only where the rule is about the system_admin role itself (granting or managing it, and the trainer scope shortcut).
    const left=(await db.query<any>("select p.proname from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname in ('private','public') and p.prosrc like '%has_staff_role(''%' order by 1")).rows.map((r:any)=>r.proname);
    assert.deepEqual(left,['admin_set_role','admin_users_check_create','admin_users_check_status','admin_users_finish_create','is_assigned_trainer','users_guard_target']);
  }finally{await db.close();}
});

test('system roles keep exactly the permissions their role checks gave them',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    for(const [n,role] of [[2,'training_admin'],[3,'trainer'],[4,'finance'],[5,'support']] as const)await setRole(db,n,role);
    await db.exec('reset role');
    assert.deepEqual(await perms(db,1),[...PERMISSION_KEYS].sort());
    assert.deepEqual(await perms(db,2),['certificates.issue','learning.manage','legal.manage','registrations.manage','settings.manage','trainers.assign','training.manage']);
    assert.deepEqual(await perms(db,3),['trainer.portal']);
    assert.deepEqual(await perms(db,4),['finance.view']);
    assert.deepEqual(await perms(db,5),['support.reply']);
    assert.deepEqual(await perms(db,6),[]);
    await asUser(db,2,ADMIN);
    for(const denied of ['audit_list','roles_list']){
      if(denied==='roles_list')await assert.rejects(rpc(db,'roles_list()'),/denied/);
      else await assert.rejects(rpc(db,'admin_list_audit()'),/denied/);
    }
    await assert.rejects(rpc(db,'admin_list_accounts()'),/denied/);
    await asUser(db,5,ADMIN);
    await assert.rejects(rpc(db,'certificate_candidates($1)',[userId(9)]),/denied/);
    assert.ok(await rpc(db,'staff_attention()'));
    await asUser(db,4,ADMIN);
    assert.ok(await rpc(db,'staff_attention()'));
    await assert.rejects(rpc(db,'support_list($1)',[true]),/Support staff required/);
    await asUser(db,6);
    await assert.rejects(rpc(db,'staff_attention()'),/denied|required/i);
  }finally{await db.close();}
});

test('a custom role grants exactly its permissions, can be edited and deactivated, and never escalates',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    const created=await rpc(db,'role_save($1,$2,$3,$4,true,null)',[null,'مسؤول شهادات','يصدر الشهادات فقط',['certificates.issue']]);
    assert.match(created.name,/^role_[0-9a-f]{10}$/);assert.equal(created.version,1);
    await setRole(db,6,created.name,true,null); // no note needed
    await db.exec('reset role');
    assert.deepEqual(await perms(db,6),['certificates.issue']);
    assert.equal((await db.query<any>("select reason from private.audit_events where action='roles.grant' and target_user_id=$1",[userId(6)])).rows[0].reason,'بدون ملاحظة');
    assert.equal((await db.query<any>("select grant_reason from private.staff_role_grants where user_id=$1",[userId(6)])).rows[0].grant_reason,null);

    await asUser(db,6,ADMIN);
    await assert.rejects(rpc(db,'training_workspace()'),/denied/);
    await assert.rejects(rpc(db,'support_list($1)',[true]),/required/);
    assert.ok(await rpc(db,'staff_attention()'));
    const ctx=await rpc(db,'access_context()');
    assert.deepEqual(ctx.roles,[created.name]);assert.deepEqual(ctx.permissions,['certificates.issue']);assert.equal(ctx.role_labels[created.name],'مسؤول شهادات');

    // Editing the role changes what holders can do at once.
    await asUser(db,1,ADMIN);
    await assert.rejects(rpc(db,'role_save($1,$2,$3,$4,true,1)',[created.name,'مسؤول شهادات','',['certificates.issue','nope.key']]),/Unknown permission/);
    const edited=await rpc(db,'role_save($1,$2,$3,$4,true,1)',[created.name,'مسؤول شهادات','',['certificates.issue','support.reply']]);
    assert.equal(edited.version,2);
    await assert.rejects(rpc(db,'role_save($1,$2,$3,$4,true,1)',[created.name,'مسؤول شهادات','',[]]),/changed by someone else/);
    await assert.rejects(rpc(db,'role_save($1,$2,$3,$4,true,null)',[null,'مسؤول شهادات','',[]]),/unique|duplicate/i);
    await asUser(db,6,ADMIN);
    assert.ok(await rpc(db,'support_list($1)',[true]));
    // Deactivating the role removes its reach without deleting anything.
    await asUser(db,1,ADMIN);
    await rpc(db,'role_save($1,$2,$3,$4,false,2)',[created.name,'مسؤول شهادات','',['certificates.issue','support.reply']]);
    await db.exec('reset role');
    assert.deepEqual(await perms(db,6),[]);
    assert.equal((await db.query<any>('select count(*)::int n from private.staff_role_grants where role_name=$1',[created.name])).rows[0].n,1);
    await asUser(db,1,ADMIN);
    await assert.rejects(setRole(db,5,created.name),/Invalid role/); // a deactivated role cannot be granted
    // Fixed roles.
    await assert.rejects(rpc(db,'role_save($1,$2,$3,$4,true,1)',['system_admin','مدير','',[]]),/fixed/);
    await assert.rejects(rpc(db,'role_save($1,$2,$3,$4,false,1)',['trainer','مدرب','',['trainer.portal']]),/cannot be deactivated/);
    const roles=await rpc(db,'roles_list()');
    assert.equal(roles.find((r:any)=>r.name==='system_admin').permissions.length,PERMISSION_KEYS.length);
    assert.equal(parseRoles(roles)?.length,roles.length);
    await asAnon(db);await assert.rejects(rpc(db,'roles_list()'),/permission denied/);
  }finally{await db.close();}
});

test('role managers cannot grant what they do not hold, cannot touch system_admin, and cannot remove themselves',async()=>{
  const db=await fixture();
  try{
    await asUser(db,1,ADMIN);
    const manager=await rpc(db,'role_save($1,$2,$3,$4,true,null)',[null,'مدير أدوار','',['roles.manage','users.view']]);
    await setRole(db,2,manager.name);
    await setRole(db,3,'training_admin');
    await asUser(db,2,ADMIN);
    // Cannot create or edit a role containing a permission the manager lacks.
    await assert.rejects(rpc(db,'role_save($1,$2,$3,$4,true,null)',[null,'تصعيد','',['roles.manage','training.manage']]),/do not hold/);
    await assert.rejects(rpc(db,'role_save($1,$2,$3,$4,true,1)',['training_admin','يدير الدورات','',['training.manage']]),/do not hold/);
    // Cannot grant a role that carries permissions they lack, nor system_admin.
    await assert.rejects(setRole(db,4,'training_admin'),/do not hold/);
    await assert.rejects(setRole(db,4,'system_admin'),/Only a system administrator/);
    await assert.rejects(setRole(db,1,'system_admin',false),/Only a system administrator/);
    // Can create and grant a role within their own permissions.
    const small=await rpc(db,'role_save($1,$2,$3,$4,true,null)',[null,'عارض مستخدمين','',['users.view']]);
    await setRole(db,5,small.name,true,'ملاحظة اختيارية');
    // The manager cannot reach other administration (no users.manage / audit.view).
    await assert.rejects(rpc(db,'admin_set_account_status($1,false,$2)',[userId(5),'Disable check']),/denied/);
    await assert.rejects(rpc(db,'admin_list_audit()'),/denied/);
    assert.ok(await rpc(db,'admin_list_accounts()'));

    // An administrator cannot remove their own role, and the last one is protected.
    await asUser(db,1,ADMIN);
    await assert.rejects(setRole(db,1,'system_admin',false),/last active system administrator/);
    await setRole(db,6,'system_admin');
    await assert.rejects(setRole(db,1,'system_admin',false),/own administrator role/);
    await asUser(db,6,ADMIN);
    await setRole(db,1,'system_admin',false,'تسليم');
    // A short note is still rejected; blank is fine.
    await assert.rejects(setRole(db,5,'support',true,'ab'),/Note must contain/);
  }finally{await db.close();}
});

test('client helpers: permission checks, access-context parsing and the role form',()=>{
  const base:AccessContext={user_id:'u',status:'active',session_valid:true,roles:['role_ab12cd34ef'],role_labels:{role_ab12cd34ef:'مسؤول'},permissions:['certificates.issue'],aal:'aal1',staff_verified:true,mfa_recent:true};
  assert.equal(hasPermission(base,'certificates.issue'),true);
  assert.equal(hasPermission(base,'training.manage'),false);
  assert.equal(staffAccessDecision(base,'certificates.issue'),'allow');
  assert.equal(staffAccessDecision(base,'training.manage'),'forbidden');
  assert.equal(staffAccessDecision({...base,roles:['system_admin'],permissions:[]},'roles.manage'),'allow');
  const parsed=parseAccessContext({user_id:'u',status:'active',session_valid:true,roles:['trainer'],staff_verified:true,mfa_recent:false,aal:'aal1'});
  assert.deepEqual(parsed?.permissions,[]);assert.deepEqual(parsed?.role_labels,{});
  assert.equal(parseAccessContext({...base,roles:['Bad Role']}),null);
  const form=(entries:[string,string][])=>{const f=new FormData();for(const [k,v] of entries)f.append(k,v);return f;};
  assert.deepEqual(parseRoleForm(form([['label','دور'],['permission','users.view'],['permission','users.view']])),{name:null,label:'دور',description:'',permissions:['users.view'],active:true,version:null});
  assert.ok('error' in parseRoleForm(form([['label','د']])));
  assert.ok('error' in parseRoleForm(form([['label','دور'],['permission','bogus.key']])));
  assert.ok('error' in parseRoleForm(form([['label','دور'],['name','role_ab12cd34ef']]))); // an edit needs the version
  assert.equal((parseRoleForm(form([['label','دور'],['name','role_ab12cd34ef'],['version','3']])) as any).active,false);
  const note=(n:string)=>validRoleChangeInput(form([['user_id','00000000-0000-4000-8000-000000000001'],['role','trainer'],['reason',n]]));
  assert.equal(note('')?.note,null);assert.equal(note('  سبب واضح ')?.note,'سبب واضح');assert.equal(note('ab'),null);
});
