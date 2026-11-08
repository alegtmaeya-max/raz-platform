import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asUser,asAnon} from './helpers/database';
import {productFixture,productRpc} from './helpers/product';

// Synthetic, ended offering: no real Auth, center or learner data.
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
  const attend=async(seconds:number,version=0)=>{
    await asUser(db,3,{aal:'aal2'});
    return productRpc(db,'learning_attendance_save($1,$2,$3,$4,$5)',[enrollment,session.id,JSON.stringify([{start,end:start+seconds}]),version,'Reviewed manual attendance']);
  };
  return {...fixture,enrollment,attend};
}

test('certificates require server-side eligibility, MFA-backed training admin and are replay-safe',async()=>{
  const {db,offering,enrollment,attend}=await endedFixture();
  try{
    const issue=()=>productRpc(db,'certificate_issue($1,$2)',[enrollment,'Completion reviewed against saved terms']);
    await asUser(db,2,{aal:'aal2'});
    await assert.rejects(issue(),/Completion requirements not met/);
    await attend(2879); // 2879/3600 is below 80%: raw seconds decide, not a rounded percentage.
    await asUser(db,2,{aal:'aal2'});
    let candidates=await productRpc(db,'certificate_candidates($1)',[offering.id]);
    assert.equal(candidates[0].eligibility.eligible,false);
    await assert.rejects(issue(),/Completion requirements not met/);
    await attend(2880,1);
    await asUser(db,2,{aal:'aal2'});
    candidates=await productRpc(db,'certificate_candidates($1)',[offering.id]);
    assert.equal(candidates[0].eligibility.eligible,true);
    assert.equal(Number(candidates[0].eligibility.attended_seconds),2880);

    await asUser(db,2);await assert.rejects(issue(),/access denied|Recent verification required/); // staff roles require aal2
    await asUser(db,3,{aal:'aal2'});await assert.rejects(issue(),/denied/);
    await asUser(db,4);await assert.rejects(issue(),/denied/);
    await asAnon(db);await assert.rejects(issue(),/permission denied/);

    await asUser(db,2,{aal:'aal2'});
    const first=await issue();
    assert.match(first.verification_code,/^[A-F0-9]{32}$/);assert.equal(first.replayed,false);
    const replay=await issue();
    assert.equal(replay.id,first.id);assert.equal(replay.replayed,true);

    await asUser(db,4);
    const mine=await productRpc(db,'certificate_mine()');
    assert.equal(mine.length,1);assert.equal(mine[0].status,'issued');
    assert.equal(mine[0].snapshot.learner_name,'Test learner');assert.equal(mine[0].snapshot.course_title,'Product course');
    assert.equal(mine[0].snapshot.eligibility,undefined);
    await assert.rejects(db.query('select * from private.certificates'),/permission denied/);
    await asUser(db,5);assert.deepEqual(await productRpc(db,'certificate_mine()'),[]);
    await assert.rejects(productRpc(db,'certificate_candidates($1)',[offering.id]),/denied/);

    await db.exec('reset role');
    assert.equal((await db.query<any>("select count(*)::int n from private.audit_events where action='certificate.issued'")).rows[0].n,1);
  }finally{await db.close();}
});

test('public verification is bounded; revocation is reasoned, audited and history stays immutable',async()=>{
  const {db,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,'Completion reviewed against saved terms']);

    await asAnon(db);
    const ok=await productRpc(db,'certificate_verify($1)',[cert.verification_code.toLowerCase()]);
    assert.equal(ok.status,'issued');assert.equal(ok.learner_name,'Test learner');assert.equal(ok.course_title,'Product course');
    assert.deepEqual(Object.keys(ok).sort(),['course_title','issued_at','learner_name','offering_ends_at','revoked_at','status']);
    assert.equal(await productRpc(db,'certificate_verify($1)',['not-a-code']),null);
    assert.equal(await productRpc(db,'certificate_verify($1)',['0'.repeat(32)]),null);
    assert.equal(await productRpc(db,'certificate_verify($1)',[null]),null);
    await assert.rejects(productRpc(db,'certificate_mine()'),/permission denied/);

    await asUser(db,2,{aal:'aal2'});
    await assert.rejects(productRpc(db,'certificate_revoke($1,$2)',[cert.id,'x']),/reason/i);
    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'Issued against corrected attendance']);
    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'Issued against corrected attendance']);
    await asAnon(db);
    const revoked=await productRpc(db,'certificate_verify($1)',[cert.verification_code]);
    assert.equal(revoked.status,'revoked');assert.ok(revoked.revoked_at);

    await asUser(db,2,{aal:'aal2'});
    const reissued=await productRpc(db,'certificate_issue($1,$2)',[enrollment,'Corrected certificate after review']);
    assert.notEqual(reissued.id,cert.id);assert.notEqual(reissued.verification_code,cert.verification_code);

    await db.exec('reset role');
    await assert.rejects(db.query("update private.certificates set snapshot='{}'::jsonb where id=$1",[reissued.id]),/Only revocation/);
    await assert.rejects(db.query("update private.certificates set status='issued',revoked_at=null,revoked_by=null,revoke_reason=null where id=$1",[cert.id]),/Only revocation/);
    await assert.rejects(db.query('delete from private.certificates where id=$1',[cert.id]),/immutable/);
    assert.equal((await db.query<any>("select count(*)::int n from private.audit_events where action='certificate.revoked'")).rows[0].n,1);
  }finally{await db.close();}
});

test('stale attendance after a session change blocks issuance until reviewed',async()=>{
  const {db,enrollment,session,attend}=await endedFixture();
  try{
    await attend(3600);
    await db.exec('reset role');await db.query('update private.training_sessions set version=version+1 where id=$1',[session.id]);
    await asUser(db,2,{aal:'aal2'});
    await assert.rejects(productRpc(db,'certificate_issue($1,$2)',[enrollment,'Completion reviewed against saved terms']),/Completion requirements not met/);
  }finally{await db.close();}
});
