import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bpsToPercent,describeRule,isRulesOverview,parseRuleForm,parseRuleTarget,percentToBps,ruleTargetValue} from '../src/lib/product/certificate-rules';

const ID='8f2d3c1a-5b7e-4c9d-9a10-2b3c4d5e6f70';
const form=(fields:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(fields)) f.set(k,v);return f;};

test('the rule target is "default", "course:<uuid>" or "offering:<uuid>" and nothing else',()=>{
  assert.deepEqual(parseRuleTarget('default'),{scope:'default',id:''});
  assert.deepEqual(parseRuleTarget(`course:${ID}`),{scope:'course',id:ID});
  assert.deepEqual(parseRuleTarget(`offering:${ID}`),{scope:'offering',id:ID});
  for(const bad of [null,undefined,'',7,'course','course:','course:abc',`default:${ID}`,`other:${ID}`,`course:${ID}:x`,`course:${ID};drop`,` course:${ID}`]) assert.equal(parseRuleTarget(bad),null,String(bad));
  assert.equal(ruleTargetValue({scope:'default',id:''}),'default');
  assert.equal(ruleTargetValue({scope:'course',id:ID}),`course:${ID}`);
});

test('attendance percent maps to basis points in the allowed range only',()=>{
  assert.equal(percentToBps('75'),7500);assert.equal(percentToBps('87.5'),8750);assert.equal(percentToBps(' 100 '),10000);
  assert.equal(percentToBps('50'),5000);assert.equal(percentToBps('99.99'),9999);assert.equal(percentToBps('٨٠'),null);
  for(const bad of ['49.99','101','100.01','0','-5','1e2','80.123','','abc','80%',null,undefined,80]) assert.equal(percentToBps(bad),null,String(bad));
  assert.equal(bpsToPercent(8750),'87.5');assert.equal(bpsToPercent(7500),'75');
});

test('the rule form needs a target, a valid percent and a reason of 3 to 500 characters',()=>{
  const ok={target:'default',min_attendance:'80',reason:'Approved by the training manager'};
  assert.deepEqual(parseRuleForm(form({...ok,require_assessments:'on'})),{target:{scope:'default',id:''},min_attendance_bps:8000,require_assessments:true,require_assignments:false,reason:ok.reason});
  const withBoth=parseRuleForm(form({...ok,target:`offering:${ID}`,require_assessments:'on',require_assignments:'on'}));
  assert.ok(!('error' in withBoth));assert.equal((withBoth as {require_assignments:boolean}).require_assignments,true);
  assert.ok('error' in parseRuleForm(form({...ok,target:'everything'})));
  assert.ok('error' in parseRuleForm(form({...ok,min_attendance:'20'})));
  assert.ok('error' in parseRuleForm(form({...ok,reason:'  '})));
  assert.ok('error' in parseRuleForm(form({...ok,reason:'ab'})));
  assert.ok('error' in parseRuleForm(form({...ok,reason:'x'.repeat(501)})));
  assert.ok(!('error' in parseRuleForm(form({...ok,reason:'x'.repeat(500)}))));
});

test('a rule is described in one plain Arabic line and the overview guard rejects malformed data',()=>{
  assert.match(describeRule({min_attendance_bps:7500,require_assessments:false,require_assignments:false}),/حضور لا يقل عن/);
  assert.doesNotMatch(describeRule({min_attendance_bps:7500,require_assessments:false,require_assignments:false}),/\+/);
  const both=describeRule({min_attendance_bps:9000,require_assessments:true,require_assignments:true});
  assert.match(both,/الاختبارات/);assert.match(both,/التكاليف/);
  const built_in={scope:'built_in',version:0,min_attendance_bps:7500,require_assessments:false,require_assignments:false};
  assert.equal(isRulesOverview({built_in,default:null,courses:[],offerings:[]}),true);
  const body={version:1,min_attendance_bps:8000,require_assessments:false,require_assignments:true,note:'n',created_at:'2026-12-01T00:00:00Z'};
  assert.equal(isRulesOverview({built_in,default:body,courses:[{...body,course_id:ID,title:'t'}],offerings:[{...body,offering_id:ID,title:'t',starts_at:'x',ends_at:'y'}]}),true);
  for(const bad of [null,{},{built_in,default:null,courses:[{}],offerings:[]},{built_in,default:{version:1},courses:[],offerings:[]},{built_in:{},default:null,courses:[],offerings:[]}]) assert.equal(isRulesOverview(bad),false);
});
