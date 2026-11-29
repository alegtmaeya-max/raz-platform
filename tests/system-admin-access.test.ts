import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asUser,asAnon,userId} from './helpers/database';
import {productFixture,productRpc} from './helpers/product';
import {hasStaffRole,staffAccessDecision,type AccessContext} from '../src/lib/access/types';

// Package 8, part 1: a system administrator passes every role check; other roles keep exactly their old reach.
test('system administrator reaches every staff area without holding the other roles',async()=>{
  const {db,offering,enroll}=await productFixture();
  try{
    await enroll();
    await asUser(db,1,{aal:'aal2'});
    const context=await productRpc(db,'access_context()');
    assert.deepEqual(context.roles,['system_admin']);

    // Training administration, learner roster, trainer workspace (every offering), support inbox, reports, certificates.
    assert.ok((await productRpc(db,'training_workspace()')).offerings.length>=1);
    assert.ok(Array.isArray(await productRpc(db,'training_my_offerings()')));
    assert.equal((await productRpc(db,'training_my_offerings()')).length,1);
    assert.ok(await productRpc(db,'support_list($1)',[true]));
    assert.ok(await productRpc(db,'learning_report($1)',[offering.id]));
    assert.ok(Array.isArray(await productRpc(db,'certificate_candidates($1)',[offering.id])));
    assert.ok(await productRpc(db,'staff_attention()'));
    const direct=(await db.query<{ok:boolean}>('select private.is_assigned_trainer($1) ok',[offering.id])).rows[0].ok;
    assert.equal(direct,true);
  }finally{await db.close();}
});

test('other roles and learners keep their previous reach; a disabled administrator gets nothing',async()=>{
  const {db,offering}=await productFixture();
  try{
    await asUser(db,2,{aal:'aal2'}); // training_admin
    await assert.rejects(productRpc(db,'admin_set_role($1,$2,true,$3)',[userId(5),'support','Not allowed for training admin']),/denied/i);
    await assert.rejects(productRpc(db,'support_list($1)',[true]),/Support staff required/);
    await asUser(db,3,{aal:'aal2'}); // trainer: own offerings only, no training administration
    assert.equal((await productRpc(db,'training_my_offerings()')).length,1);
    await assert.rejects(productRpc(db,'training_workspace()'),/denied/i);
    await asUser(db,4);
    await assert.rejects(productRpc(db,'training_my_offerings()'),/denied/i);
    assert.equal((await db.query<{ok:boolean}>('select private.is_assigned_trainer($1) ok',[offering.id])).rows[0].ok,false);
    await asAnon(db);
    await assert.rejects(productRpc(db,'training_workspace()'),/denied|permission/i);

    // Disabled administrator: the shortcut never applies to an inactive subject.
    await db.exec('reset role');
    await db.query("update private.access_subjects set status='disabled',status_reason='Isolated test' where user_id=$1",[userId(1)]);
    await asUser(db,1,{aal:'aal2'});
    await assert.rejects(productRpc(db,'training_workspace()'),/denied|required/i);
  }finally{await db.close();}
});

test('client helper mirrors the database rule',()=>{
  const base:AccessContext={user_id:'u',status:'active',session_valid:true,roles:['system_admin'],role_labels:{},permissions:[],aal:'aal1',staff_verified:true,mfa_recent:false};
  for(const role of ['system_admin','training_admin','trainer','finance','support'] as const){
    assert.equal(hasStaffRole(base,role),true);
    assert.equal(staffAccessDecision(base,role),'allow');
  }
  const trainer={...base,roles:['trainer']} as AccessContext;
  assert.equal(hasStaffRole(trainer,'trainer'),true);
  assert.equal(hasStaffRole(trainer,'training_admin'),false);
  assert.equal(staffAccessDecision(trainer,'training_admin'),'forbidden');
  assert.equal(staffAccessDecision({...base,status:'disabled'},'trainer'),'disabled');
  assert.equal(staffAccessDecision({...base,roles:[]},'trainer'),'forbidden');
});
