import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSaudiPhone,validateName,parseProfileForm,parseTrainerForm,parseReviewForm,profileErrorMessage,NAME_MAX,TRAINER_BIO_MAX} from '../src/lib/profile/input';

const form=(entries:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(entries))f.set(k,v);return f;};
const UUID='123e4567-e89b-42d3-a456-426614174000';

test('phone: the three accepted formats normalise to +9665XXXXXXXX, empty clears, everything else is refused',()=>{
  for(const input of ['0512345678','512345678','+966512345678',' 05 1234-5678 ','٠٥١٢٣٤٥٦٧٨','(051) 234 5678'])assert.deepEqual(normalizeSaudiPhone(input),{value:'+966512345678'},input);
  assert.deepEqual(normalizeSaudiPhone(''),{value:null});assert.deepEqual(normalizeSaudiPhone('   '),{value:null});
  for(const bad of ['0412345678','12345','+966412345678','+9665123456789','966512345678','00966512345678','abc','0512345678x','+971512345678','05123456789'])
    assert.ok('error' in normalizeSaudiPhone(bad),bad);
});

test('name: whitespace is squashed and 3–100 characters are required',()=>{
  assert.deepEqual(validateName('  سارة   الأحمد '),{value:'سارة الأحمد'});
  assert.ok('error' in validateName('ab'));assert.ok('error' in validateName('   a  '));assert.ok('error' in validateName(''));
  assert.deepEqual(validateName('x'.repeat(NAME_MAX)),{value:'x'.repeat(NAME_MAX)});assert.ok('error' in validateName('x'.repeat(NAME_MAX+1)));
});

test('profile form: reports the first problem in Arabic and returns normalised values',()=>{
  assert.deepEqual(parseProfileForm(form({name:' علي  محمد ',phone:'0555000111'})),{value:{name:'علي محمد',phone:'+966555000111'}});
  assert.deepEqual(parseProfileForm(form({name:'علي محمد'})),{value:{name:'علي محمد',phone:null}});
  assert.match((parseProfileForm(form({name:'ab',phone:''})) as any).error,/الاسم/);
  assert.match((parseProfileForm(form({name:'علي محمد',phone:'123'})) as any).error,/الجوال/);
  assert.ok('error' in parseProfileForm(new FormData()));
});

test('trainer form: lengths are checked and values trimmed',()=>{
  assert.deepEqual(parseTrainerForm(form({display_name:'  د. خالد  المدرب ',specialty:' الجودة ',bio:' نبذة '})),{value:{name:'د. خالد المدرب',specialty:'الجودة',bio:'نبذة'}});
  assert.ok('error' in parseTrainerForm(form({display_name:'a',specialty:'',bio:''})));
  assert.ok('error' in parseTrainerForm(form({display_name:'Name',specialty:'x'.repeat(301),bio:''})));
  assert.ok('error' in parseTrainerForm(form({display_name:'Name',specialty:'',bio:'x'.repeat(TRAINER_BIO_MAX+1)})));
  assert.deepEqual(parseTrainerForm(form({display_name:'Name',specialty:'',bio:''})),{value:{name:'Name',specialty:'',bio:''}});
});

test('review form: approve needs no note, a return note is optional (3–500 characters when written), ids must be UUIDs',()=>{
  assert.deepEqual(parseReviewForm(form({revision_id:UUID,decision:'approve'})),{value:{id:UUID,approve:true,reason:null}});
  assert.deepEqual(parseReviewForm(form({revision_id:UUID,decision:'return',reason:'  عدّل الاسم  '})),{value:{id:UUID,approve:false,reason:'عدّل الاسم'}});
  for(const reason of ['','  '])assert.deepEqual(parseReviewForm(form({revision_id:UUID,decision:'return',reason})),{value:{id:UUID,approve:false,reason:null}},JSON.stringify(reason));
  for(const reason of ['ab','x'.repeat(501)])assert.ok('error' in parseReviewForm(form({revision_id:UUID,decision:'return',reason})),reason);
  assert.ok('error' in parseReviewForm(form({revision_id:'nope',decision:'approve'})));
  assert.ok('error' in parseReviewForm(form({revision_id:UUID,decision:'delete'})));
});

test('database refusals map to Arabic text and never echo raw messages',()=>{
  for(const [message,code] of [['Invalid phone','22023'],['Invalid name','22023'],['Invalid trainer profile','22023'],['No changes to submit','22023'],['Revision already decided','40001'],
    ['Profile updates temporarily limited','PT429'],['Trainer access denied','42501'],['Account unavailable','42501'],['something unexpected','XX000']]){
    const text=profileErrorMessage({code,message});
    assert.match(text,/[؀-ۿ]/);assert.ok(!text.includes(message),message);
  }
  assert.match(profileErrorMessage({code:'40001',message:'Revision already decided'}),/مسؤول آخر/);
});
