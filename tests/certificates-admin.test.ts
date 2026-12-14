import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asUser,asAnon,userId} from './helpers/database';
import {productFixture,productRpc} from './helpers/product';

// Synthetic, ended offering: no real Auth, center or learner data. Mirrors product-certificates.test.ts.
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

const REASON='Completion reviewed against saved terms';

test('certificate admin reads need the certificates.issue permission and nobody else gets them',async()=>{
  const {db,offering,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);
    const calls:Array<[string,unknown[]]>=[
      ['certificate_search($1)',['']],['certificate_detail($1)',[cert.id]],['certificate_filters()',[]],
      ['certificate_offerings()',[]],['certificate_offering_info($1)',[offering.id]],['certificate_export()',[]],
      ['certificate_issue_all($1,$2)',[offering.id,REASON]],
    ];
    for(const user of [3,4,5]){
      await asUser(db,user,{aal:'aal2'});
      for(const [call,args] of calls) await assert.rejects(productRpc(db,call,args),/denied/,`${user} ${call}`);
    }
    await asAnon(db);
    for(const [call,args] of calls) await assert.rejects(productRpc(db,call,args),/permission denied/,call);
  }finally{await db.close();}
});

test('search finds a certificate by name, email, display number and short code; filters, counts and paging are exact',async()=>{
  const {db,offering,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);
    const search=(text:string,extra:Record<string,unknown>={})=>productRpc(db,'certificate_search($1,$2,$3,$4,$5,$6,$7,$8)',
      [text,extra.course??null,extra.offering??null,extra.status??'all',extra.from??null,extra.to??null,extra.page??1,extra.size??25]);
    for(const q of ['','Test learner','test lea',cert.certificate_number,cert.certificate_number.toLowerCase(),cert.verification_code,
      cert.verification_code.toLowerCase(),`${cert.verification_code.slice(0,4)}-${cert.verification_code.slice(4,8)}-${cert.verification_code.slice(8)}`]){
      const found=await search(q);
      assert.equal(found.total,1,`query ${q}`);assert.equal(found.rows[0].id,cert.id);
    }
    assert.equal((await search('nobody-by-this-name')).total,0);
    // LIKE wildcards in the query are literal text, not patterns.
    assert.equal((await search('%')).total,0);assert.equal((await search('_')).total,0);
    const all=await search('');
    assert.equal(all.issued,1);assert.equal(all.revoked,0);assert.equal(all.rows[0].offering_id,offering.id);
    assert.equal((await search('',{offering:offering.id})).total,1);
    assert.equal((await search('',{offering:'00000000-0000-0000-0000-000000000000'})).total,0);
    assert.equal((await search('',{status:'revoked'})).total,0);
    assert.equal((await search('',{from:'2999-01-01'})).total,0);
    assert.equal((await search('',{to:'2000-01-01'})).total,0);
    assert.equal((await search('',{from:'2000-01-01',to:'2999-01-01'})).total,1);
    assert.equal((await search('',{page:2})).rows.length,0);
    await assert.rejects(search('',{page:0}),/Invalid certificate search/);
    await assert.rejects(search('',{size:101}),/Invalid certificate search/);
    await assert.rejects(search('',{status:'other'}),/Invalid certificate search/);
    await assert.rejects(search('',{from:'2026-02-01',to:'2026-01-01'}),/Invalid certificate search/);
    await assert.rejects(search('x'.repeat(161)),/Invalid certificate search/);

    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'Issued against corrected attendance']);
    const after=await search('');
    assert.equal(after.issued,0);assert.equal(after.revoked,1);
    assert.equal((await search('',{status:'revoked'})).total,1);assert.equal((await search('',{status:'issued'})).total,0);
  }finally{await db.close();}
});

test('detail shows the snapshot, who acted and the certificate history, and refuses an unknown id',async()=>{
  const {db,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);
    let detail=await productRpc(db,'certificate_detail($1)',[cert.id]);
    assert.equal(detail.certificate.status,'issued');assert.equal(detail.certificate.snapshot.learner_name,'Test learner');
    assert.equal(detail.certificate.snapshot.eligibility,undefined);assert.equal(detail.certificate.eligibility.eligible,true);
    assert.equal(detail.certificate.issue_reason,REASON);assert.equal(detail.history.length,1);assert.equal(detail.history[0].action,'certificate.issued');
    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'Issued against corrected attendance']);
    detail=await productRpc(db,'certificate_detail($1)',[cert.id]);
    assert.equal(detail.certificate.status,'revoked');assert.equal(detail.certificate.revoke_reason,'Issued against corrected attendance');
    assert.deepEqual(detail.history.map((h:any)=>h.action),['certificate.issued','certificate.revoked']);
    await assert.rejects(productRpc(db,'certificate_detail($1)',['00000000-0000-0000-0000-000000000000']),/Certificate unavailable/);
  }finally{await db.close();}
});

test('offering overview counts ready learners only after the offering ended and never changes eligibility',async()=>{
  const {db,offering,enrollment,attend}=await endedFixture();
  try{
    await asUser(db,2,{aal:'aal2'});
    let list=await productRpc(db,'certificate_offerings()');
    let row=list.rows.find((r:any)=>r.id===offering.id);
    assert.equal(row.enrolled,1);assert.equal(row.ready,0);assert.equal(row.issued,0);assert.equal(row.ended,true);
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    row=(await productRpc(db,'certificate_offerings()')).rows.find((r:any)=>r.id===offering.id);
    assert.equal(row.ready,1);
    const info=await productRpc(db,'certificate_offering_info($1)',[offering.id]);
    assert.equal(info.ended,true);assert.equal(info.course_title,'Product course');
    await assert.rejects(productRpc(db,'certificate_offering_info($1)',['00000000-0000-0000-0000-000000000000']),/Offering unavailable/);
    await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);
    row=(await productRpc(db,'certificate_offerings()')).rows.find((r:any)=>r.id===offering.id);
    assert.equal(row.ready,0);assert.equal(row.issued,1);
    await assert.rejects(productRpc(db,'certificate_offerings($1,$2)',[0,20]),/Invalid page/);
    await assert.rejects(productRpc(db,'certificate_offerings($1,$2)',[1,51]),/Invalid page/);
  }finally{await db.close();}
});

test('bulk issue takes an optional reason, issues only eligible learners once, and replays without duplicates',async()=>{
  const {db,offering,enrollment,attend}=await endedFixture();
  try{
    await asUser(db,2,{aal:'aal2'});
    await assert.rejects(productRpc(db,'certificate_issue_all($1,$2)',[offering.id,'x'.repeat(501)]),/reason/i);
    let result=await productRpc(db,'certificate_issue_all($1,$2)',[offering.id,REASON]);
    assert.equal(result.issued,0); // not eligible yet: attendance not recorded
    await attend(2879);
    await asUser(db,2,{aal:'aal2'});
    assert.equal((await productRpc(db,'certificate_issue_all($1,$2)',[offering.id,REASON])).issued,0);
    await attend(3600,1);
    await asUser(db,2,{aal:'aal2'});
    result=await productRpc(db,'certificate_issue_all($1,$2)',[offering.id,REASON]);
    assert.equal(result.issued,1);assert.equal(result.failed,0);assert.equal(result.more,false);
    const again=await productRpc(db,'certificate_issue_all($1,$2)',[offering.id,REASON]);
    assert.equal(again.issued,0);
    await assert.rejects(productRpc(db,'certificate_issue_all($1,$2)',['00000000-0000-0000-0000-000000000000',REASON]),/Offering unavailable/);
    await db.exec('reset role');
    assert.equal((await db.query<any>("select count(*)::int n from private.certificates where enrollment_id=$1 and status='issued'",[enrollment])).rows[0].n,1);
    assert.equal((await db.query<any>("select count(*)::int n from private.audit_events where action='certificate.issued'")).rows[0].n,1);
    assert.equal((await db.query<any>("select count(*)::int n from private.audit_events where action='certificate.bulk_issued'")).rows[0].n,4);
  }finally{await db.close();}
});

test('bulk issue skips the actor\'s own enrollment and counts it',async()=>{
  const {db,offering,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await db.exec('reset role');
    await db.query('alter table public.enrollments disable trigger user');
    await db.query('update public.enrollments set learner_id=$1 where id=$2',[userId(2),enrollment]);
    await db.query('alter table public.enrollments enable trigger user');
    await asUser(db,2,{aal:'aal2'});
    const result=await productRpc(db,'certificate_issue_all($1,$2)',[offering.id,REASON]);
    assert.equal(result.issued,0);assert.equal(result.skipped_self,1);
    await db.exec('reset role');
    assert.equal((await db.query<any>('select count(*)::int n from private.certificates')).rows[0].n,0);
  }finally{await db.close();}
});

test('export is audited, rate limited, filtered and carries no verification secrets beyond the staff-visible code',async()=>{
  const {db,offering,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);
    const rows=await productRpc(db,'certificate_export($1,$2)',[offering.id,'all']);
    assert.equal(rows.length,1);assert.equal(rows[0].id,cert.id);assert.equal(rows[0].learner_name,'Test learner');
    assert.equal((await productRpc(db,'certificate_export($1,$2)',[null,'revoked'])).length,0);
    await assert.rejects(productRpc(db,'certificate_export($1,$2)',[null,'nope']),/Invalid export request/);
    for(let i=0;i<3;i++) await productRpc(db,'certificate_export()');
    await assert.rejects(productRpc(db,'certificate_export()'),/Export temporarily limited/);
    await db.exec('reset role');
    assert.equal((await db.query<any>("select count(*)::int n from private.audit_events where action='certificate.export'")).rows[0].n,5);
  }finally{await db.close();}
});
