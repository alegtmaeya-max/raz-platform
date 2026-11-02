import {test} from 'node:test';
import assert from 'node:assert/strict';
import {asUser,asAnon,userId} from './helpers/database';
import {productFixture,productRpc} from './helpers/product';

test('materials respect enrollment, publication and availability; staff revisions remain private',async()=>{
  const {db,enroll,offering}=await productFixture();
  try{
    await enroll();await asUser(db,3,{aal:'aal2'});
    const save=(published:boolean,from:string,until:string|null=null)=>productRpc(db,'learning_material_save($1,null,$2,$3,$4,$5,$6,$7,0)',[offering.id,'Test material','Authorized learning notes.','https://example.test/material',published,from,until]);
    const id=await save(false,'2020-01-01');await save(true,'2099-01-01');await save(true,'2020-01-01','2021-01-01');
    await asUser(db,4);assert.equal((await productRpc(db,'learning_workspace($1,true)',[offering.id])).materials.length,0);
    await asUser(db,3,{aal:'aal2'});
    await productRpc(db,'learning_material_save($1,$2,$3,$4,$5,true,$6,null,1)',[offering.id,id,'Published note','Authorized content','https://example.test/material','2020-01-01']);
    await assert.rejects(productRpc(db,'learning_material_save($1,$2,$3,$4,$5,true,$6,null,1)',[offering.id,id,'Stale note','Bad update','','2020-01-01']),/Stale material/);
    await asUser(db,4);const own=await productRpc(db,'learning_workspace($1,true)',[offering.id]);assert.equal(own.materials.length,1);assert.equal(own.materials[0].version,2);assert.deepEqual(own.learners,[]);
    await assert.rejects(db.query('select * from private.learning_material_revisions'),/permission denied/);
    await asUser(db,5);await assert.rejects(productRpc(db,'learning_workspace($1)',[offering.id]),/denied/);
    await asAnon(db);await assert.rejects(productRpc(db,'learning_workspace($1)',[offering.id]),/permission denied/);
    await db.exec('reset role');assert.equal((await db.query<any>('select count(*)::int n from private.learning_material_revisions where material_id=$1',[id])).rows[0].n,2);
  }finally{await db.close();}
});

test('attendance merges overlap, clips boundaries, preserves correction history and rejects stale edits',async()=>{
  const {db,enroll,offering,session}=await productFixture();
  try{
    const enrollment=await enroll();await db.exec('reset role');
    // Past synthetic session: no real Auth or center data.
    await db.query("update private.training_sessions set starts_at='2020-01-01T09:00:00Z',ends_at='2020-01-01T10:00:00Z' where id=$1",[session.id]);
    const start=Date.parse('2020-01-01T09:00:00Z')/1000;
    await asUser(db,3,{aal:'aal2'});
    const periods=[{start:start-300,end:start+1800},{start:start+900,end:start+2880},{start:start+900,end:start+2880}];
    const save=(version:number,rows=periods)=>productRpc(db,'learning_attendance_save($1,$2,$3,$4,$5)',[enrollment,session.id,JSON.stringify(rows),version,'Reviewed manual attendance']);
    const record=await save(0);assert.equal(Number(record.attended_seconds),2880);assert.equal(Number(record.scheduled_seconds),3600);
    await assert.rejects(save(0),/Attendance changed/);
    await asUser(db,4);const own=await productRpc(db,'learning_workspace($1,true)',[offering.id]);assert.equal(own.attendance[0].meets_threshold,true);
    await assert.rejects(save(1),/editor denied/);
    await asUser(db,3,{aal:'aal2'});await save(1,[{start,end:start+2879}]);
    await asUser(db,4);assert.equal((await productRpc(db,'learning_workspace($1,true)',[offering.id])).attendance[0].meets_threshold,false);
    await db.exec('reset role');assert.equal((await db.query<any>('select count(*)::int n from private.learning_attendance_revisions')).rows[0].n,2);
    await db.query('update private.training_sessions set version=version+1 where id=$1',[session.id]);
    await asUser(db,4);assert.equal((await productRpc(db,'learning_workspace($1,true)',[offering.id])).attendance[0].needs_review,true);
  }finally{await db.close();}
});

test('a trainer loses write access immediately after assignment revocation',async()=>{
  const {db,offering}=await productFixture();
  try{
    await db.exec('reset role');await db.query('update private.offering_trainers set revoked_at=now() where trainer_id=$1',[userId(3)]);
    await asUser(db,3,{aal:'aal2'});
    await assert.rejects(productRpc(db,'learning_material_save($1,null,$2,$3,$4,true,$5,null,0)',[offering.id,'Blocked','Blocked material','','2020-01-01']),/editor denied/);
    await assert.rejects(productRpc(db,'learning_workspace($1)',[offering.id]),/denied/);
  }finally{await db.close();}
});
