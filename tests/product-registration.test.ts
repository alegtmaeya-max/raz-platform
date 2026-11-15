import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asAnon, asUser, userId } from './helpers/database';
import { productFixture, productRpc } from './helpers/product';

test('free enrollment stores immutable consent and exact terms, and replay creates no duplicate audit', async()=>{
  const {db,enroll,offering,context}=await productFixture();
  try {
    const id=await enroll(); assert.equal(await enroll(),id);
    const own=await productRpc(db,'training_my_enrollments()');
    assert.equal(own.length,1); assert.equal(own[0].status,'active');
    await asUser(db,2,{aal:'aal2'});
    const roster=await productRpc(db,'registration_roster($1)',[offering.id]);
    assert.equal(roster.length,1);assert.equal(roster[0].id,id);assert.equal(roster[0].status,'active');
    await productRpc(db,'registration_configure($1,$2,true,2,$3)',['New approved fixture','Updated fixture policy does not overwrite existing consent.','Update fixture policy']);
    await asUser(db,4);assert.equal(await enroll(),id);
    await db.exec('reset role');
    const stored=(await db.query<any>('select * from private.registration_consents where enrollment_id=$1',[id])).rows[0];
    assert.equal(stored.policy_id,context.policy.id);
    assert.equal((await db.query<any>("select count(*)::int n from private.audit_events where action='registration.free_confirmed'")).rows[0].n,1);
    assert.equal((await db.query<any>('select accepted_terms_version_id from public.enrollments where id=$1',[id])).rows[0].accepted_terms_version_id,context.terms_id);
    await assert.rejects(db.query('update private.registration_consents set policy_id=$1 where enrollment_id=$2',[context.policy.id,id]),/append.only|immutable/i);
    assert.equal(offering.capacity,1);
  }finally{await db.close();}
});

test('last seat is consumed once and a second learner cannot exceed capacity',async()=>{
  const {db,enroll,offering}=await productFixture();
  try{
    await enroll();await asUser(db,5);await assert.rejects(enroll(),/No seats/);
    const context=await productRpc(db,'registration_context($1)',[offering.id]);assert.equal(context.remaining,0);assert.equal(context.enrollment,null);
    await assert.rejects(db.query("insert into public.enrollments(learner_id,offering_id,status) values($1,$2,'active')",[userId(5),offering.id]),/permission denied/);
    await db.exec('reset role');assert.equal((await db.query<any>('select count(*)::int n from public.enrollments')).rows[0].n,1);
  }finally{await db.close();}
});

test('rejects stale terms, missing consent, paid offerings, closed windows and disabled registration',async()=>{
  const {db,enroll,offering,context}=await productFixture();
  try{
    await assert.rejects(productRpc(db,'registration_enroll_free($1,$2,$3,$4,false)',[offering.id,context.terms_id,context.policy.id,'Learner']),/consent/);
    await assert.rejects(productRpc(db,'registration_enroll_free($1,$2,$3,$4,true)',[offering.id,userId(99),context.policy.id,'Learner']),/Terms changed/);
    await db.exec('reset role'); await db.query('update public.offerings set price_halalas=100 where id=$1',[offering.id]);
    await asUser(db,4);await assert.rejects(enroll(),/Payment required/);
    await db.exec('reset role');await db.query("update public.offerings set price_halalas=0,registration_closes_at='2021-01-01' where id=$1",[offering.id]);
    await asUser(db,4);await assert.rejects(enroll(),/window closed/);
    await db.exec('reset role');await db.query("update public.offerings set registration_closes_at='2099-01-09' where id=$1",[offering.id]);
    await db.exec('update private.registration_settings set enabled=false');
    await asUser(db,4);await assert.rejects(enroll(),/disabled/);
    await db.exec('reset role');assert.equal((await db.query<any>('select count(*)::int n from public.enrollments')).rows[0].n,0);
  }finally{await db.close();}
});

test('private records and administration reject other roles, anonymous and revoked sessions',async()=>{
  const {db,enroll,offering}=await productFixture();
  try{
    await assert.rejects(productRpc(db,'registration_settings_read()'),/denied/);
    await assert.rejects(productRpc(db,'registration_roster($1)',[offering.id]),/denied/);
    await assert.rejects(db.query('select * from private.registration_consents'),/permission denied/);
    await productRpc(db,'revoke_current_session()');await assert.rejects(enroll(),/session required/);
    await asAnon(db);await assert.rejects(productRpc(db,'registration_context($1)',[offering.id]),/permission denied/);
    await asUser(db,2);assert.equal(typeof (await productRpc(db,'registration_settings_read()')).version,'number'); // password-only staff session is valid
  }finally{await db.close();}
});
