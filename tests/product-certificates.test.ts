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

test('certificates require server-side eligibility, a training admin and are replay-safe',async()=>{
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

    await asUser(db,3,{aal:'aal2'});await assert.rejects(issue(),/denied/);
    await asUser(db,4);await assert.rejects(issue(),/denied/);
    await asAnon(db);await assert.rejects(issue(),/permission denied/);

    await asUser(db,2,{aal:'aal2'});
    const first=await issue();
    assert.match(first.verification_code,/^[0-9A-HJKMNP-TV-Z]{12}$/);assert.match(first.certificate_number,/^RAZ-\d{4}-00001$/);assert.equal(first.replayed,false);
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

test('public verification is bounded; revocation is audited and history stays immutable',async()=>{
  const {db,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,'Completion reviewed against saved terms']);

    await asAnon(db);
    const ok=await productRpc(db,'certificate_verify($1)',[cert.verification_code.toLowerCase()]);
    assert.equal(ok.status,'issued');assert.equal(ok.learner_name,'Test learner');assert.equal(ok.course_title,'Product course');
    assert.deepEqual(Object.keys(ok).sort(),['certificate_number','course_title','issued_at','learner_name','offering_ends_at','revoked_at','status']);
    assert.equal(await productRpc(db,'certificate_verify($1)',['not-a-code']),null);
    assert.equal(await productRpc(db,'certificate_verify($1)',['0'.repeat(32)]),null);
    assert.equal(await productRpc(db,'certificate_verify($1)',[null]),null);
    await assert.rejects(productRpc(db,'certificate_mine()'),/permission denied/);

    await asUser(db,2,{aal:'aal2'});
    await assert.rejects(productRpc(db,'certificate_revoke($1,$2)',[cert.id,'x'.repeat(501)]),/reason/i);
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

test('short codes: legacy codes stay valid, input is normalized like the client, numbers are sequential and are not credentials',async()=>{
  const {db,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,'Completion reviewed against saved terms']);
    const year=new Date(Date.now()+3*3600*1000).getUTCFullYear();
    assert.equal(cert.certificate_number,`RAZ-${year}-00001`);

    // Typed variants of the same short code, including Crockford lookalikes, find the certificate.
    const code:string=cert.verification_code;
    const grouped=`${code.slice(0,4)}-${code.slice(4,8)}-${code.slice(8)}`;
    await asAnon(db);
    for(const typed of [code,code.toLowerCase(),grouped,grouped.toLowerCase(),` ${code.slice(0,6)} ${code.slice(6)} `,code.replace(/0/g,'o').replace(/1/g,'l')]){
      const found=await productRpc(db,'certificate_verify($1)',[typed]);
      assert.equal(found?.status,'issued',typed);assert.equal(found.certificate_number,`RAZ-${year}-00001`);
    }
    // The display number and the unused letter U are not credentials.
    assert.equal(await productRpc(db,'certificate_verify($1)',[`RAZ-${year}-00001`]),null);
    assert.equal(await productRpc(db,'certificate_verify($1)',['U'.repeat(12)]),null);
    assert.equal(await productRpc(db,'certificate_verify($1)',['0'.repeat(12)]),null);

    // A certificate issued before this migration keeps its 32-hex code and verifies, in any case.
    // Revoke through the API first (second issue needs a free enrollment), then rewrite the stored code as a legacy one.
    await asUser(db,2,{aal:'aal2'});
    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'Superseded by corrected certificate']);
    await db.exec('reset role');
    const legacy='0123456789ABCDEF0123456789ABCDEF';
    await db.query("alter table private.certificates disable trigger certificate_history_guard");
    await db.query("update private.certificates set verification_code=$1,certificate_number=null where id=$2",[legacy,cert.id]);
    await db.query("alter table private.certificates enable trigger certificate_history_guard");
    await asAnon(db);
    const old=await productRpc(db,'certificate_verify($1)',[legacy.toLowerCase()]);
    assert.ok(old);assert.equal(old.certificate_number,null);assert.equal(old.learner_name,'Test learner');assert.equal(old.status,'revoked');
    assert.ok(await productRpc(db,'certificate_verify($1)',['0123-4567-89AB-CDEF-0123-4567-89AB-CDEF']));

    // Stored codes are constrained to the two formats.
    await db.exec('reset role');
    await db.query("alter table private.certificates disable trigger certificate_history_guard");
    for(const bad of ['0123456789ab','ILOU00000000','123','Z'.repeat(13)]){
      await assert.rejects(db.query("update private.certificates set verification_code=$1 where id=$2",[bad,cert.id]),/certificates_verification_code_check/,bad);
    }
    await db.query("alter table private.certificates enable trigger certificate_history_guard");

    // Second certificate in the same year gets the next number and a different code.
    await asUser(db,2,{aal:'aal2'});
    const second=await productRpc(db,'certificate_issue($1,$2)',[enrollment,'Corrected certificate after review']);
    assert.equal(second.certificate_number,`RAZ-${year}-00002`);
    assert.match(second.verification_code,/^[0-9A-HJKMNP-TV-Z]{12}$/);
    assert.notEqual(second.verification_code,legacy);
  }finally{await db.close();}
});

test('generated short codes use the full alphabet and never contain ambiguous letters',async()=>{
  const {db}=await endedFixture();
  try{
    await db.exec('reset role');
    const rows=(await db.query<any>("select private.certificate_new_code() c from generate_series(1,2000)")).rows.map(r=>r.c as string);
    assert.ok(rows.every(c=>/^[0-9A-HJKMNP-TV-Z]{12}$/.test(c)));
    assert.equal(new Set(rows).size,rows.length);
    const seen=new Set(rows.join(''));
    assert.equal(seen.size,32);
    // Each position must be able to take every symbol: no fixed or biased leading character.
    for(let i=0;i<12;i++)assert.ok(new Set(rows.map(c=>c[i])).size>=30,`position ${i}`);
  }finally{await db.close();}
});

test('the database normalizer matches the TypeScript one',async()=>{
  const {db}=await endedFixture();
  try{
    await db.exec('reset role');
    const {normalizeCertificateCode}=await import('../src/lib/product/certificates');
    const inputs=['7m3k-q9t2-v8za','O0O0IlI1L1l1','0123456789abcdef0123456789abcdef','U00000000000','1234','',' 7M3K Q9T2 V8ZA ','zzzzzzzzzzzz'];
    for(const input of inputs){
      const got=(await db.query<any>("select private.certificate_normalize_code($1) c",[input])).rows[0].c;
      assert.equal(got,normalizeCertificateCode(input),JSON.stringify(input));
    }
  }finally{await db.close();}
});
