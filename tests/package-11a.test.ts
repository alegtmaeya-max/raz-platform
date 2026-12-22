import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asUser,asAnon,userId} from './helpers/database';
import {productFixture,productRpc} from './helpers/product';

// Package 11أ: no action asks for a reason any more. A blank reason is stored as null, a written one is kept (at most 500
// characters), and the audit entry is written either way. Synthetic fixture only: users 1 admin, 2 training admin, 3 trainer, 4 learner.
const ADMIN={aal:'aal2' as const};
const LONG='x'.repeat(501);
async function endedFixture(){
  const fixture=await productFixture();
  const {db,offering,session}=fixture;
  const enrollment=await fixture.enroll();
  await db.exec('reset role');
  await db.query("update private.training_sessions set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T10:00:00Z' where id=$1",[session.id]);
  await db.query("alter table public.offerings disable trigger user");
  await db.query("update public.offerings set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T13:00:00Z',registration_opens_at='2019-12-01T00:00:00Z',registration_closes_at='2019-12-31T00:00:00Z' where id=$1",[offering.id]);
  await db.query("alter table public.offerings enable trigger user");
  const start=Date.parse('2020-01-01T09:00:00Z')/1000;
  await asUser(db,3,ADMIN);
  await productRpc(db,'learning_attendance_save($1,$2,$3,$4)',[enrollment,session.id,JSON.stringify([{start,end:start+3600}]),0]);
  return {...fixture,enrollment};
}
const audit=async(db:any,action:string)=>{await db.exec('reset role');return (await db.query('select reason from private.audit_events where action=$1 order by created_at,id',[action])).rows as Array<{reason:string|null}>;};

test('a certificate is issued and revoked without a reason; the public page shows it revoked and the audit rows keep a null reason',async()=>{
  const {db,enrollment}=await endedFixture();
  try{
    await asUser(db,2,ADMIN);
    const cert=await productRpc(db,'certificate_issue($1)',[enrollment]);
    assert.ok(cert.id&&cert.verification_code);
    await productRpc(db,'certificate_revoke($1)',[cert.id]);
    const detail=await productRpc(db,'certificate_detail($1)',[cert.id]);
    assert.equal(detail.certificate.status,'revoked');assert.equal(detail.certificate.revoke_reason,null);assert.equal(detail.certificate.issue_reason,null);
    await asAnon(db);
    const verified=await productRpc(db,'certificate_verify($1)',[cert.verification_code]);
    assert.equal(verified.status,'revoked');
    assert.equal(verified.revoke_reason??null,null,'the public page never needs a reason');
    assert.deepEqual(await audit(db,'certificate.issued'),[{reason:null}]);
    assert.deepEqual(await audit(db,'certificate.revoked'),[{reason:null}]);
  }finally{await db.close();}
});

test('a written reason is still kept, trimmed; a blank one becomes null; more than 500 characters is refused',async()=>{
  const {db,enrollment}=await endedFixture();
  try{
    await asUser(db,2,ADMIN);
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,'  ملاحظة اختيارية  ']);
    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'   ']);
    assert.deepEqual(await audit(db,'certificate.issued'),[{reason:'ملاحظة اختيارية'}]);
    assert.deepEqual(await audit(db,'certificate.revoked'),[{reason:null}]);
    await asUser(db,2,ADMIN);
    await assert.rejects(productRpc(db,'certificate_resend($1,$2)',[cert.id,LONG]),{code:'22023'});
    await assert.rejects(productRpc(db,'certificate_revoke($1,$2)',[cert.id,LONG]),{code:'22023'});
    const detail=await productRpc(db,'certificate_detail($1)',[cert.id]);
    assert.equal(detail.certificate.issue_reason,'ملاحظة اختيارية');assert.equal(detail.certificate.revoke_reason,null);
  }finally{await db.close();}
});

test('returning a trainer profile without a note succeeds and the trainer reads it as returned with no note',async()=>{
  const {db}=await productFixture();
  try{
    await asUser(db,3,ADMIN);
    const sent=await productRpc<any>(db,'trainer_profile_submit($1,$2,$3)',['Needs Work','Spec','Bio']);
    await asUser(db,2,ADMIN);
    assert.equal((await productRpc<any>(db,'trainer_profile_review($1,false)',[sent.id])).status,'returned');
    await asUser(db,3,ADMIN);
    const view=await productRpc<any>(db,'profile_read()');
    assert.equal(view.trainer.profile.status,'returned');
    assert.equal(view.trainer.returned.reason??null,null,'the page then shows its default text «يرجى مراجعة ملفك وتحديثه ثم إرساله مجددًا»');
    assert.deepEqual(await audit(db,'trainer_profile.returned'),[{reason:null}]);
  }finally{await db.close();}
});

test('the columns and constraints that held a reason accept null and refuse more than 500 characters',async()=>{
  const {db}=await productFixture();
  try{
    await db.exec('reset role');
    const columns=await db.query<{t:string;c:string}>(`select table_name t,column_name c from information_schema.columns where table_schema='private' and is_nullable='NO'
      and (table_name,column_name) in (('audit_events','reason'),('certificates','issue_reason'),('learning_activity_revisions','reason'),('learning_attendance_revisions','reason'),
      ('learning_submission_reviews','reason'),('offering_trainers','reason'),('revoked_sessions','reason'),('session_delivery_revisions','reason'),
      ('certificate_template_versions','note'),('certificate_rule_versions','note'))`);
    assert.deepEqual(columns.rows,[],'none of these is NOT NULL any more');
    const defs=(await db.query<{n:string;d:string}>("select conname n,pg_get_constraintdef(oid) d from pg_constraint where conname in ('certificates_check','trainer_profile_revisions_check')")).rows;
    for(const row of defs){assert.doesNotMatch(row.d,/revoke_reason IS NOT NULL|review_reason IS NOT NULL/,row.n);}
  }finally{await db.close();}
});

test('the retired TOTP functions and tables are gone, while the password-session helper the permission checks use stays',async()=>{
  const {db}=await productFixture();
  try{
    await db.exec('reset role');
    const gone=(await db.query<{n:string}>("select proname n from pg_proc where proname ~ '^(staff_mfa_|approve_staff_mfa|enable_staff_mfa)' or proname='mfa_subject_session_active'")).rows;
    assert.deepEqual(gone,[]);
    const tables=(await db.query<{n:string}>("select relname n from pg_class where relname ~ '^staff_mfa_'")).rows;
    assert.deepEqual(tables,[]);
    const kept=(await db.query<{n:string}>("select proname n from pg_proc where proname in ('mfa_recent','staff_verified') order by 1")).rows.map(r=>r.n);
    assert.deepEqual(kept,['mfa_recent','staff_verified']);
  }finally{await db.close();}
});

test('every public function with a reason keeps its grants: signed-in staff only, anonymous visitors denied',async()=>{
  const {db}=await productFixture();
  try{
    await db.exec('reset role');
    const fns=(await db.query<{name:string;a:boolean;b:boolean}>(`select p.proname name,has_function_privilege('anon',p.oid,'execute') a,has_function_privilege('authenticated',p.oid,'execute') b
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and pg_get_function_arguments(p.oid) ~* '\\mreason text DEFAULT NULL'`)).rows;
    assert.ok(fns.length>=24,`found ${fns.length}`);
    for(const f of fns){assert.equal(f.a,false,`anon must not execute ${f.name}`);assert.equal(f.b,true,`authenticated executes ${f.name}`);}
    await asAnon(db);
    const zero='00000000-0000-4000-8000-000000000000';
    for(const call of ['certificate_revoke($1)','certificate_issue($1)','certificate_resend($1)','certificate_issue_all($1)','assessment_close($1)','admin_revoke_sessions($1)']){
      await assert.rejects(productRpc(db,call,[zero]),/permission denied/,call);
    }
    await assert.rejects(productRpc(db,'admin_set_account_status($1,true)',[zero]),/permission denied/);
    await assert.rejects(productRpc(db,'trainer_profile_review($1,false)',[zero]),/permission denied/);
    await assert.rejects(productRpc(db,"legal_publish('privacy',1)"),/permission denied/);
    await assert.rejects(productRpc(db,'support_transition($1,1,$2)',[zero,'close']),/permission denied/);
    void userId;
  }finally{await db.close();}
});
