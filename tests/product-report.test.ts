import test from 'node:test';
import assert from 'node:assert/strict';
import {productFixture,productRpc as rpc} from './helpers/product';
import {asUser} from './helpers/database';
import {csvCell,learningCsv} from '../src/lib/product/report';
test('CSV quotes fields, preserves Arabic and neutralizes spreadsheet formulas',()=>{
  for(const value of ['=1+1','+cmd','-2+3','@SUM(A1)',' \t=1','\r\n+1'])assert.ok(csvCell(value).startsWith('"\''));
  assert.equal(csvCell('اسم "المتدرب", راز'),'"اسم ""المتدرب"", راز"');
  assert.equal(csvCell('plain\ntext'),'"plain\ntext"');
  assert.ok(learningCsv({offering_id:'x',generated_at:'now',rows:[]}).startsWith('\ufeff'));
});
test('report denominator includes unrecorded active sessions and stays scoped to assigned editors',async()=>{
  const {db,offering}=await productFixture();
  try{
    const ctx=await rpc(db,'registration_context($1)',[offering.id]);await rpc(db,'registration_enroll_free($1,$2,$3,$4,true)',[offering.id,ctx.terms_id,ctx.policy.id,'=Test learner']);
    await assert.rejects(rpc(db,'learning_report($1)',[offering.id]),{code:'42501'});
    await asUser(db,3,{aal:'aal2'});const report=await rpc(db,'learning_report($1)',[offering.id]);
    assert.equal(report.rows.length,1);assert.equal(report.rows[0].scheduled_seconds,7200);assert.equal(report.rows[0].recorded_sessions,0);assert.equal(report.rows[0].attended_seconds,0);assert.equal(report.rows[0].session_count,1);
    assert.ok(learningCsv(report).includes('"\'=Test learner"'));
    await asUser(db,1,{aal:'aal2'});assert.ok(await rpc(db,'learning_report($1)',[offering.id])); // 2026-11-29: a system administrator now passes every role check.
    await asUser(db,5);await assert.rejects(rpc(db,'learning_report($1)',[offering.id]),{code:'42501'});
  }finally{await db.close();}
});
