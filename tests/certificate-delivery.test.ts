import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asUser,asAnon} from './helpers/database';
import {productFixture,productRpc} from './helpers/product';

// Synthetic, ended offering with one eligible learner and one issued certificate.
async function issuedFixture() {
  const fixture=await productFixture();
  const {db,offering,session}=fixture;
  const enrollment=await fixture.enroll();
  await db.exec('reset role');
  await db.query("update private.training_sessions set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T10:00:00Z' where id=$1",[session.id]);
  await db.query("alter table public.offerings disable trigger user");
  await db.query("update public.offerings set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T13:00:00Z',registration_opens_at='2019-12-01T00:00:00Z',registration_closes_at='2019-12-31T00:00:00Z' where id=$1",[offering.id]);
  await db.query("alter table public.offerings enable trigger user");
  const start=Date.parse('2020-01-01T09:00:00Z')/1000;
  await asUser(db,3,{aal:'aal2'});
  await productRpc(db,'learning_attendance_save($1,$2,$3,$4,$5)',[enrollment,session.id,JSON.stringify([{start,end:start+3600}]),0,'Reviewed manual attendance']);
  await asUser(db,2,{aal:'aal2'});
  const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,'Completion reviewed against saved terms']);
  return {...fixture,enrollment,cert};
}
const REASON='Learner asked for the notice again';
const outbox=async(db:any)=>{await db.exec('reset role');return (await db.query("select dedupe_key,kind,payload from private.notification_outbox where kind='certificate_issued' order by dedupe_key")).rows as any[];};

test('resending the notice queues a new message with its own key, keeps history and is audited',async()=>{
  const {db,cert,offering}=await issuedFixture();
  try{
    assert.deepEqual((await outbox(db)).map((r)=>r.dedupe_key),[`certificate:${cert.id}`],'the first notice was queued at issue time');
    await asUser(db,2,{aal:'aal2'});
    assert.deepEqual(await productRpc(db,'certificate_resend($1,$2)',[cert.id,REASON]),{resend_number:1});
    assert.deepEqual(await productRpc(db,'certificate_resend($1,$2)',[cert.id,REASON]),{resend_number:2});
    const rows=await outbox(db);
    assert.deepEqual(rows.map((r)=>r.dedupe_key),[`certificate:${cert.id}`,`certificate:${cert.id}:resend:1`,`certificate:${cert.id}:resend:2`]);
    assert.equal(rows[1].payload.offering_id,offering.id);assert.equal(rows[1].payload.course_title,'Product course');
    await asUser(db,2,{aal:'aal2'});
    const detail=await productRpc(db,'certificate_detail($1)',[cert.id]);
    assert.deepEqual(detail.history.map((h:any)=>h.action),['certificate.issued','certificate.resent','certificate.resent']);
    assert.equal(detail.certificate.status,'issued');
  }finally{await db.close();}
});

test('resend is limited to 3 a day, refused for revoked certificates, takes an optional reason and the certificates.issue permission',async()=>{
  const {db,cert}=await issuedFixture();
  try{
    await asUser(db,2,{aal:'aal2'});
    await assert.rejects(productRpc(db,'certificate_resend($1,$2)',[cert.id,'x'.repeat(501)]),/reason/i);
    await assert.rejects(productRpc(db,'certificate_resend($1,$2)',['00000000-0000-4000-8000-000000000000',REASON]),{code:'22023'});
    for(let i=0;i<3;i++) await productRpc(db,'certificate_resend($1,$2)',[cert.id,i===0?null:REASON]); // the first one has no reason
    await assert.rejects(productRpc(db,'certificate_resend($1,$2)',[cert.id,REASON]),{code:'PT429'});
    assert.equal((await outbox(db)).length,4,'the refused fourth send queued nothing');
    for(const user of [3,4,5]){await asUser(db,user,{aal:'aal2'});await assert.rejects(productRpc(db,'certificate_resend($1,$2)',[cert.id,REASON]),/denied|permission/i,`user ${user}`);}
    await asAnon(db);
    await assert.rejects(productRpc(db,'certificate_resend($1,$2)',[cert.id,REASON]),/permission denied/);
    await asUser(db,2,{aal:'aal2'});
    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'Revoked for the resend test']);
    await assert.rejects(productRpc(db,'certificate_resend($1,$2)',[cert.id,REASON]),{code:'23514'});
  }finally{await db.close();}
});

test('the print file source returns issued certificates in parts, is audited, and leaves out revoked ones',async()=>{
  const {db,cert,offering}=await issuedFixture();
  try{
    await asUser(db,2,{aal:'aal2'});
    const info=await productRpc(db,'certificate_offering_info($1)',[offering.id]);
    assert.equal(info.issued,1);assert.equal(info.course_title,'Product course');assert.ok(info.rule);
    const part=await productRpc(db,'certificate_bulk_read($1)',[offering.id]);
    assert.equal(part.total,1);assert.equal(part.part,1);assert.equal(part.parts,1);assert.equal(part.part_size,50);
    assert.equal(part.certificates.length,1);assert.equal(part.certificates[0].id,cert.id);
    assert.equal(part.certificates[0].snapshot.learner_name,'Test learner');
    assert.equal('eligibility' in part.certificates[0].snapshot,false,'the eligibility record is not part of a print file');
    assert.equal((await productRpc(db,'certificate_bulk_read($1,$2,$3)',[offering.id,2,50])).certificates.length,0);
    for(const bad of [[0,50],[1,0],[1,51],[201,50]]) await assert.rejects(productRpc(db,'certificate_bulk_read($1,$2,$3)',[offering.id,bad[0],bad[1]]),{code:'22023'});
    await assert.rejects(productRpc(db,'certificate_bulk_read($1)',['00000000-0000-4000-8000-000000000000']),{code:'22023'});
    await db.exec('reset role');
    const audits=(await db.query("select details from private.audit_events where action='certificate.bulk_pdf' order by created_at")).rows as any[];
    assert.equal(audits.length,2);assert.equal(audits[0].details.count,1);assert.equal(audits[0].details.offering_id,offering.id);
    for(const user of [3,4,5]){await asUser(db,user,{aal:'aal2'});await assert.rejects(productRpc(db,'certificate_bulk_read($1)',[offering.id]),/denied/,`user ${user}`);}
    await asAnon(db);
    await assert.rejects(productRpc(db,'certificate_bulk_read($1)',[offering.id]),/permission denied/);
    await asUser(db,2,{aal:'aal2'});
    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'Revoked for the print test']);
    const after=await productRpc(db,'certificate_bulk_read($1)',[offering.id]);
    assert.equal(after.total,0);assert.equal(after.certificates.length,0);assert.equal(after.parts,1);
    assert.equal((await productRpc(db,'certificate_offering_info($1)',[offering.id])).issued,0);
  }finally{await db.close();}
});

test('print file requests are rate limited to 10 per 10 minutes',async()=>{
  const {db,offering}=await issuedFixture();
  try{
    await asUser(db,2,{aal:'aal2'});
    for(let i=0;i<10;i++) await productRpc(db,'certificate_bulk_read($1)',[offering.id]);
    await assert.rejects(productRpc(db,'certificate_bulk_read($1)',[offering.id]),{code:'PT429'});
  }finally{await db.close();}
});
