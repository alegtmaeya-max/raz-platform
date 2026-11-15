import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {productFixture,productRpc as rpc} from './helpers/product';
import {asUser,asAnon,createUser,userId} from './helpers/database';
async function fixture(){const f=await productFixture();for(const n of [6,7]){await f.db.exec('reset role');await createUser(f.db,n,{mfa:true});await asUser(f.db,1,{aal:'aal2'});await rpc(f.db,'admin_set_role($1,$2,true,$3)',[userId(n),'support','Assign fixture support role']);}await asUser(f.db,4);return f;}
test('ticket ownership, queue summaries and atomic claim prevent cross-account access',async()=>{
  const {db}=await fixture();const id=randomUUID();
  try{
    await rpc(db,'support_create($1,$2,$3)',[id,'A learner question','Private details']);
    assert.equal(await rpc(db,'support_create($1,$2,$3)',[id,'A learner question','Private details']),id);
    await assert.rejects(rpc(db,'support_create($1,$2,$3)',[id,'Different question','Private details']),{code:'40001'});
    await asUser(db,5);assert.deepEqual(await rpc(db,'support_list(false)'),[]);
    await assert.rejects(rpc(db,'support_read($1,false)',[id]),{code:'42501'});
    await asUser(db,2,{aal:'aal2'});await assert.rejects(rpc(db,'support_list(true)'),{code:'42501'});
    await asUser(db,6,{aal:'aal2'});const queue=await rpc(db,'support_list(true)');assert.equal(queue[0].id,id);assert.equal(JSON.stringify(queue).includes('Private details'),false);
    await assert.rejects(rpc(db,'support_read($1,true)',[id]),{code:'42501'});
    await rpc(db,'support_claim($1,1)',[id]);assert.equal((await rpc(db,'support_read($1,true)',[id])).messages[0].body,'Private details');
    await asUser(db,7,{aal:'aal2'});await assert.rejects(rpc(db,'support_claim($1,1)',[id]),{code:'40001'});await assert.rejects(rpc(db,'support_read($1,true)',[id]),{code:'42501'});
    await assert.rejects(db.query('select * from private.support_messages'),{code:'42501'});
    await asAnon(db);await assert.rejects(rpc(db,'support_list(false)'),{code:'42501'});
  }finally{await db.close();}
});
test('replies are idempotent and append-only; close/reopen/release honor versions and role revocation',async()=>{
  const {db}=await fixture();const id=randomUUID(),message=randomUUID();
  try{
    await rpc(db,'support_create($1,$2,$3)',[id,'A question','First message']);await asUser(db,6,{aal:'aal2'});await rpc(db,'support_claim($1,1)',[id]);
    await rpc(db,'support_reply($1,$2,$3,true)',[id,message,'Support response']);await rpc(db,'support_reply($1,$2,$3,true)',[id,message,'Support response']);
    let detail=await rpc(db,'support_read($1,true)',[id]);assert.equal(detail.messages.length,2);assert.equal(detail.version,3);assert.equal(detail.status,'waiting');
    await assert.rejects(rpc(db,'support_transition($1,2,$2,$3)',[id,'close','Resolved request']),{code:'40001'});
    await rpc(db,'support_transition($1,3,$2,$3)',[id,'close','Resolved request']);await asUser(db,4);
    await assert.rejects(rpc(db,'support_reply($1,$2,$3,false)',[id,randomUUID(),'Late response']),{code:'23514'});
    await asUser(db,6,{aal:'aal2'});await rpc(db,'support_transition($1,4,$2,$3)',[id,'reopen','Needs more information']);
    await asUser(db,1,{aal:'aal2'});await rpc(db,'admin_set_role($1,$2,false,$3)',[userId(6),'support','Revoke support fixture']);
    await asUser(db,6,{aal:'aal2'});await assert.rejects(rpc(db,'support_read($1,true)',[id]),{code:'42501'});
    await asUser(db,7,{aal:'aal2'});assert.equal((await rpc(db,'support_list(true)'))[0].unassigned,true);await rpc(db,'support_claim($1,5)',[id]);
    await rpc(db,'support_transition($1,6,$2,$3)',[id,'release','Return to support queue']);
    await assert.rejects(rpc(db,'support_read($1,true)',[id]),{code:'42501'});
    await db.exec('reset role');await assert.rejects(db.query('delete from private.support_messages where id=$1',[message]),{code:'42501'});
  }finally{await db.close();}
});
test('support creation enforces bounded request volume',async()=>{
  const {db}=await fixture();try{for(let i=0;i<5;i++)await rpc(db,'support_create($1,$2,$3)',[randomUUID(),'Question '+i,'Test details']);await assert.rejects(rpc(db,'support_create($1,$2,$3)',[randomUUID(),'One more question','Test details']),{code:'54000'});}finally{await db.close();}
});
