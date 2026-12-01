import {test} from 'node:test';
import assert from 'node:assert/strict';
import {csvCell,parseCreateForm,parseEmailForm,parseNameForm, parseTrainerProfileForm,parseStatusForm,parseUserSearch,traineesCsv,userSearchHref} from '../src/lib/admin-users/input';
import {adminUsersFailure} from '../src/lib/admin-users/messages';
import {parseAccessContext} from '../src/lib/access/types';

const ID='44444444-4444-4444-8444-444444444444';
const form=(entries:[string,string][])=>{const f=new FormData();for(const [k,v] of entries)f.append(k,v);return f;};

test('create form: trims, lowercases, de-duplicates roles and rejects bad input',()=>{
  const ok=parseCreateForm(form([['full_name','  سارة   محمد '],['email',' Sara@Example.TEST '],['role','trainer'],['role','trainer'],['role','role_ab12cd34ef']]));
  assert.deepEqual(ok,{value:{email:'sara@example.test',full_name:'سارة محمد',roles:['trainer','role_ab12cd34ef']}});
  for(const bad of [[['full_name','س'],['email','a@example.test']],[['full_name','سارة محمد'],['email','nope']],[['full_name','<b>سارة</b>'],['email','a@example.test']],
    [['full_name','سارة محمد'],['email','a@example.test'],['role','Bad Role']]] as [string,string][][])assert.ok('error' in parseCreateForm(form(bad)));
  assert.ok('error' in parseCreateForm(form([['full_name','سارة محمد'],['email','a@example.test'],...Array.from({length:11},(_,i)=>['role','role_aaaaaa'+String(i).padStart(2,'0')] as [string,string])])));
});

test('name, email and status forms',()=>{
  assert.deepEqual(parseNameForm(form([['user_id',ID],['full_name',' اسم  جديد ']])),{value:{userId:ID,name:'اسم جديد'}});
  assert.ok('error' in parseNameForm(form([['user_id','x'],['full_name','اسم جديد']])));
  assert.deepEqual(parseEmailForm(form([['user_id',ID],['email','A@B.co']])),{value:{userId:ID,email:'a@b.co'}});
  assert.ok('error' in parseEmailForm(form([['user_id',ID],['email','a@b']])));
  assert.deepEqual(parseStatusForm(form([['user_id',ID],['enabled','false'],['reason','  مخالفة السياسة  ']])),{value:{userId:ID,enabled:false,reason:'مخالفة السياسة'}});
  for(const bad of [[['user_id',ID],['enabled','maybe'],['reason','سبب كافٍ جدًا']],[['user_id',ID],['enabled','true'],['reason','قصير']],[['user_id',ID],['reason','سبب كافٍ جدًا']]] as [string,string][][])assert.ok('error' in parseStatusForm(form(bad)));
});

test('search parameters are normalized and round-trip to links',()=>{
  assert.deepEqual(parseUserSearch({}),{q:'',kind:'all',role:'',status:'all',page:1});
  assert.deepEqual(parseUserSearch({q:'  منى ',kind:'trainer',role:'training_admin',status:'disabled',page:'3'}),{q:'منى',kind:'trainer',role:'training_admin',status:'disabled',page:3});
  assert.deepEqual(parseUserSearch({kind:'bogus',role:'Bad Role',status:'x',page:'-4'}),{q:'',kind:'all',role:'',status:'all',page:1});
  assert.deepEqual(parseUserSearch({q:['a','b'],page:['2']}),{q:'a',kind:'all',role:'',status:'all',page:2});
  assert.equal(parseUserSearch({q:'x'.repeat(500)}).q.length,160);
  assert.equal(userSearchHref({}),'/admin/users');
  assert.equal(userSearchHref({q:'منى',kind:'staff',status:'active',page:2}),'/admin/users?q=%D9%85%D9%86%D9%89&kind=staff&status=active&page=2');
});

test('CSV cells cannot run as spreadsheet formulas and quoting is correct',()=>{
  assert.equal(csvCell('=HYPERLINK("x")'),'"\'=HYPERLINK(""x"")"');
  for(const v of ['+1','-1','@x','\tx'])assert.ok(csvCell(v).startsWith("'")||csvCell(v).startsWith('"\''));
  assert.equal(csvCell('a,b'),'"a,b"');assert.equal(csvCell('say "hi"'),'"say ""hi"""');assert.equal(csvCell(null),'');assert.equal(csvCell(3),'3');
  const csv=traineesCsv([{full_name:'=cmd',email:'a@example.test',phone:null,status:'active',created_at:'2026-11-29T10:00:00Z',last_sign_in_at:null,enrollments:2}]);
  assert.ok(csv.startsWith('﻿الاسم,'));
  assert.ok(csv.includes("'=cmd,a@example.test,,نشط,2026-11-29T10:00:00Z,,2\r\n"));
  assert.equal(csv.split('\r\n').length,3);
});

test('error tokens map to Arabic text and unknown ones never leak',()=>{
  assert.match(adminUsersFailure(409,'db_23505'),/مسجّل/);
  assert.match(adminUsersFailure(404,undefined),/غير متاحة/);
  assert.match(adminUsersFailure(500,'<script>'),/تعذر تنفيذ/);
  assert.ok(!adminUsersFailure(500,'__proto__').includes('__proto__'));
});

test('access context carries the password flag and defaults to false',()=>{
  const base={user_id:'u',status:'active',session_valid:true,roles:[],staff_verified:false,mfa_recent:false,aal:'aal1'};
  assert.equal(parseAccessContext(base)?.must_change_password,false);
  assert.equal(parseAccessContext({...base,must_change_password:true})?.must_change_password,true);
  assert.equal(parseAccessContext({...base,must_change_password:'true'})?.must_change_password,false);
});

test('trainer profile form: bounds, version and angle brackets',()=>{
  const id='00000000-0000-4000-8000-000000000003';
  const form=(o:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries({user_id:id,expected_version:'3',bio:'نبذة',specialty:'القيادة',...o}))f.set(k,v);return f;};
  assert.deepEqual(parseTrainerProfileForm(form({})),{value:{userId:id,bio:'نبذة',specialty:'القيادة',version:3}});
  assert.deepEqual(parseTrainerProfileForm(form({bio:'',specialty:'  '})),{value:{userId:id,bio:'',specialty:'',version:3}});
  for(const bad of ([{user_id:'x'},{expected_version:'-1'},{expected_version:'abc'},{bio:'x'.repeat(4001)},{specialty:'x'.repeat(301)},{bio:'<b>'}] as Record<string,string>[]))assert.ok('error' in parseTrainerProfileForm(form(bad)),JSON.stringify(bad).slice(0,40));
  assert.ok('value' in parseTrainerProfileForm(form({bio:'x'.repeat(4000),specialty:'x'.repeat(300)})));
});
