import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asUser,asAnon} from './helpers/database';
import {productFixture,productRpc} from './helpers/product';

// Same ended-offering fixture as the other certificate tests: synthetic data only.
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
  const attend=async(seconds:number)=>{
    await asUser(db,3,{aal:'aal2'});
    return productRpc(db,'learning_attendance_save($1,$2,$3,$4,$5)',[enrollment,session.id,JSON.stringify([{start,end:start+seconds}]),0,'Reviewed manual attendance']);
  };
  return {...fixture,enrollment,attend};
}

const REASON='Completion reviewed against saved terms';
/** Smallest thing the database accepts as WebP: the RIFF/WEBP header plus filler. The server validates real images with sharp before they get here. */
function webp(seed=0):string {
  const bytes=Buffer.alloc(160,seed);
  bytes.write('RIFF',0,'ascii');bytes.writeUInt32LE(152,4);bytes.write('WEBP',8,'ascii');
  return bytes.toString('base64');
}
const template=(extra:Record<string,unknown>={})=>({
  title:'شهادة إتمام',body:'تشهد {اسم_الدورة} بأن {اسم_المتدرب} أتمّ {عدد_الساعات} ساعة من {تاريخ_البداية} إلى {تاريخ_النهاية}، رقم {رقم_الشهادة}',
  institution_name:'مركز راز للتدريب',license_number:'TVTC-123',orientation:'landscape',logo_asset_id:null,signatories:[],...extra,
});
const save=(db:any,course:string|null,content:unknown,approve:boolean)=>productRpc(db,'certificate_template_save($1,$2,$3,$4)',[course,JSON.stringify(content),approve,'Template reviewed by the center']);
const asset=(db:any,kind:string,seed=1,label='Image')=>productRpc(db,'certificate_asset_save($1,$2,$3,$4,$5)',[kind,label,webp(seed),300,100]);

test('template and image functions are closed to everyone without certificates.issue',async()=>{
  const {db,offering}=await endedFixture();
  try{
    const calls:Array<[string,unknown[]]>=[
      ['certificate_asset_save($1,$2,$3,$4,$5)',['logo','x',webp(),10,10]],['certificate_assets_list()',[]],
      ['certificate_template_save($1,$2,$3,$4)',[null,JSON.stringify(template()),true,REASON]],['certificate_template_read($1)',[null]],['certificate_templates_overview()',[]],
    ];
    for(const user of [3,4,5]){
      await asUser(db,user,{aal:'aal2'});
      for(const [call,args] of calls) await assert.rejects(productRpc(db,call,args),/denied/,`${user} ${call}`);
    }
    await asAnon(db);
    for(const [call,args] of calls) await assert.rejects(productRpc(db,call,args),/permission denied/,call);
    await asAnon(db);
    await assert.rejects(productRpc(db,'certificate_asset_read($1)',[offering.id]),/permission denied/);
  }finally{await db.close();}
});

test('images: only WebP of a sane size, deduplicated by content, audited and immutable',async()=>{
  const {db}=await endedFixture();
  try{
    await asUser(db,2,{aal:'aal2'});
    const first=await asset(db,'logo',1,'Logo');
    assert.equal(first.replayed,false);
    assert.equal((await asset(db,'logo',1,'Same bytes')).replayed,true);
    assert.equal((await asset(db,'logo',1)).id,first.id);
    assert.notEqual((await asset(db,'signature',1)).id,first.id); // same bytes, other kind: separate row
    const rejects=(kind:string,data:string,pattern=/Invalid image/)=>assert.rejects(productRpc(db,'certificate_asset_save($1,$2,$3,$4,$5)',[kind,'x',data,10,10]),pattern);
    await rejects('banner',webp());
    await rejects('logo',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'.padEnd(200,' ')).toString('base64'));
    await rejects('logo',Buffer.alloc(160,7).toString('base64')); // right size, no RIFF/WEBP header
    await rejects('logo',Buffer.alloc(20,1).toString('base64')); // too small
    const huge=Buffer.alloc(262145,1);huge.write('RIFF',0,'ascii');huge.write('WEBP',8,'ascii');
    await rejects('logo',huge.toString('base64'));
    await rejects('logo','%%%not-base64%%%');
    await assert.rejects(productRpc(db,'certificate_asset_save($1,$2,$3,$4,$5)',['logo','',webp(9),10,10]),/Invalid image/);
    await assert.rejects(productRpc(db,'certificate_asset_save($1,$2,$3,$4,$5)',['logo','x',webp(9),0,10]),/Invalid image|violates check/);
    const list=await productRpc(db,'certificate_assets_list()');
    assert.equal(list.length,2);assert.equal(list.find((a:any)=>a.id===first.id).label,'Logo');
    assert.equal(list[0].data,undefined);
    const read=await productRpc(db,'certificate_asset_read($1)',[first.id]);
    assert.equal(read.content_type,'image/webp');assert.equal(read.data_base64,webp(1));
    await db.exec('reset role');
    assert.equal((await db.query<any>("select count(*)::int n from private.audit_events where action='certificate.asset_saved'")).rows[0].n,2);
    await assert.rejects(db.query("update private.certificate_assets set label='changed' where id=$1",[first.id]),/immutable/);
    await assert.rejects(db.query('delete from private.certificate_assets where id=$1',[first.id]),/immutable/);
    await assert.rejects(db.query('truncate private.certificate_assets'),/immutable/);
  }finally{await db.close();}
});

test('template content is validated: variables, sizes, image kinds and unknown keys',async()=>{
  const {db}=await endedFixture();
  try{
    await asUser(db,2,{aal:'aal2'});
    const logo=await asset(db,'logo',1),sign=await asset(db,'signature',2);
    const bad=(content:unknown,pattern=/Invalid template|Unknown template variable|Template image unavailable/)=>assert.rejects(save(db,null,content,true),pattern);
    await bad(template({body:'يشهد {اسم_خاطئ} بذلك تمامًا'}),/Unknown template variable/);
    await bad(template({body:'نص فيه قوس مفتوح { وبلا إغلاق وطويل'}),/Unknown template variable/);
    await bad(template({body:'قصير'}));
    await bad(template({title:'  '}));
    await bad(template({orientation:'diagonal'}));
    await bad(template({license_number:'x'.repeat(61)}));
    await bad(template({extra:'nope'}));
    await bad(template({logo_asset_id:sign.id}),/Template image unavailable/); // a signature is not a logo
    await bad(template({signatories:[{name:'علي',title:'مدير',asset_id:logo.id}]}),/Template image unavailable/);
    await bad(template({signatories:[1,2,3,4].map(i=>({name:`موقع ${i}`,title:'مدير'}))}));
    await bad(template({signatories:[{name:'علي',title:'مدير',extra:1}]}));
    await bad(template({signatories:[{name:'ع',title:'مدير'}]}));
    await bad(template({logo_asset_id:'00000000-0000-0000-0000-000000000000'}),/Template image unavailable/);
    await bad(template({logo_asset_id:'not-a-uuid'}));
    await assert.rejects(save(db,'00000000-0000-0000-0000-000000000000',template(),true),/Course unavailable/);
    await assert.rejects(productRpc(db,'certificate_template_save($1,$2,$3,$4)',[null,JSON.stringify(template()),true,'x'.repeat(501)]),/reason/i);
    const ok=await save(db,null,template({logo_asset_id:logo.id,signatories:[{name:'علي',title:'مدير التدريب',asset_id:sign.id},{name:'سارة',title:'المشرفة'}]}),true);
    assert.equal(ok.version,1);assert.equal(ok.status,'approved');
    const read=await productRpc(db,'certificate_template_read($1)',[null]);
    assert.equal(read.latest.content.signatories.length,2);assert.equal(read.latest.content.signatories[1].asset_id,null);
    assert.equal(read.latest.content.license_number,'TVTC-123');
  }finally{await db.close();}
});

test('versions are immutable, drafts are never used to issue, and the latest approved version wins',async()=>{
  const {db,enrollment,attend,offering}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    await save(db,null,template({title:'مسودة افتراضية'}),false);
    let overview=await productRpc(db,'certificate_templates_overview()');
    assert.equal(overview.default.status,'draft');assert.equal(overview.default_approved,false);
    const cert=await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);
    let detail=await productRpc(db,'certificate_detail($1)',[cert.id]);
    assert.equal(detail.certificate.snapshot.template,undefined); // no approved template: the built-in sheet applies
    assert.equal(detail.certificate.snapshot.hours,1);
    await productRpc(db,'certificate_revoke($1,$2)',[cert.id,'Reissue with the approved template']);

    await save(db,null,template({title:'القالب الافتراضي المعتمد'}),true);
    const second=await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);
    detail=await productRpc(db,'certificate_detail($1)',[second.id]);
    assert.equal(detail.certificate.snapshot.template.content.title,'القالب الافتراضي المعتمد');
    assert.equal(detail.certificate.snapshot.template.course_id,null);
    assert.equal(detail.certificate.snapshot.template.version,2);

    // A newer default (draft or approved) and a course template never touch the certificate already issued.
    const course=detail.offering.course_id;
    await save(db,course,template({title:'قالب الدورة'}),true);
    await save(db,null,template({title:'افتراضي أحدث'}),true);
    detail=await productRpc(db,'certificate_detail($1)',[second.id]);
    assert.equal(detail.certificate.snapshot.template.content.title,'القالب الافتراضي المعتمد');
    await productRpc(db,'certificate_revoke($1,$2)',[second.id,'Reissue with the course template']);
    const third=await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);
    detail=await productRpc(db,'certificate_detail($1)',[third.id]);
    assert.equal(detail.certificate.snapshot.template.content.title,'قالب الدورة');
    assert.equal(detail.certificate.snapshot.template.course_id,course);

    overview=await productRpc(db,'certificate_templates_overview()');
    assert.equal(overview.default.version,3);assert.equal(overview.default_approved,true);
    assert.equal(overview.courses.length,1);assert.equal(overview.courses[0].course_id,course);assert.equal(overview.courses[0].approved,true);
    const read=await productRpc(db,'certificate_template_read($1)',[course]);
    assert.equal(read.latest.version,1);assert.equal(read.in_force.version,1);assert.equal(read.default_in_force.version,3);
    assert.deepEqual((await productRpc(db,'certificate_template_read($1)',[null])).history.map((h:any)=>h.version),[3,2,1]);
    await assert.rejects(productRpc(db,'certificate_template_read($1)',['00000000-0000-0000-0000-000000000000']),/Course unavailable/);

    await db.exec('reset role');
    await assert.rejects(db.query("update private.certificate_template_versions set status='draft' where course_id is null"),/immutable/);
    await assert.rejects(db.query('delete from private.certificate_template_versions'),/immutable/);
    await assert.rejects(db.query('truncate private.certificate_template_versions'),/immutable/);
    assert.equal((await db.query<any>("select count(*)::int n from private.audit_events where action='certificate.template_saved'")).rows[0].n,4);
    assert.ok(offering.id);
  }finally{await db.close();}
});

test('a learner reads only the images of their own certificates; staff read all; others none',async()=>{
  const {db,enrollment,attend}=await endedFixture();
  try{
    await attend(3600);
    await asUser(db,2,{aal:'aal2'});
    const logo=await asset(db,'logo',1),sign=await asset(db,'signature',2),unused=await asset(db,'logo',3);
    await save(db,null,template({logo_asset_id:logo.id,signatories:[{name:'علي',title:'مدير التدريب',asset_id:sign.id}]}),true);
    await productRpc(db,'certificate_issue($1,$2)',[enrollment,REASON]);

    await asUser(db,4); // the learner of the enrollment
    assert.equal((await productRpc(db,'certificate_asset_read($1)',[logo.id])).data_base64,webp(1));
    assert.equal((await productRpc(db,'certificate_asset_read($1)',[sign.id])).data_base64,webp(2));
    await assert.rejects(productRpc(db,'certificate_asset_read($1)',[unused.id]),/Image unavailable/);
    const mine=await productRpc(db,'certificate_mine()');
    assert.equal(mine[0].snapshot.template.content.logo_asset_id,logo.id);assert.equal(mine[0].snapshot.eligibility,undefined);
    await asUser(db,5);
    await assert.rejects(productRpc(db,'certificate_asset_read($1)',[logo.id]),/Image unavailable/);
    await asUser(db,3,{aal:'aal2'});
    await assert.rejects(productRpc(db,'certificate_asset_read($1)',[logo.id]),/Image unavailable/);
    await asUser(db,2,{aal:'aal2'});
    assert.equal((await productRpc(db,'certificate_asset_read($1)',[unused.id])).data_base64,webp(3));
    await assert.rejects(productRpc(db,'certificate_asset_read($1)',['00000000-0000-0000-0000-000000000000']),/Image unavailable/);
    await asAnon(db);
    await assert.rejects(productRpc(db,'certificate_asset_read($1)',[logo.id]),/permission denied/);
    // Public verification still exposes the same bounded fields only.
    const code=(await (async()=>{await asUser(db,2,{aal:'aal2'});return productRpc(db,'certificate_search($1)',['']);})()).rows[0].verification_code;
    await asAnon(db);
    assert.deepEqual(Object.keys(await productRpc(db,'certificate_verify($1)',[code])).sort(),['certificate_number','course_title','issued_at','learner_name','offering_ends_at','revoked_at','status']);
  }finally{await db.close();}
});
