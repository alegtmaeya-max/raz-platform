import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addMinutes,followEnd,formatMakkahArabic,instantToLocal,localToInstant,minutesBetween,offeringDateErrors,overlapMessage,registrationDefaults,roundUpToStep,sessionDefaults,sessionEndFor,sessionOutsideMessage,windowDefaults} from '../src/lib/training/schedule-rules';
import {validateTrainingInput,type TrainingInputContext} from '../src/lib/training/input-validation';
import {parseTrainingChange} from '../src/lib/training/validation';

test('Makkah local strings convert to instants and back, and impossible dates are rejected',()=>{
  const instant=localToInstant('2060-12-15T17:00');assert.equal(new Date(instant!).toISOString(),'2060-12-15T14:00:00.000Z');
  assert.equal(instantToLocal(instant!),'2060-12-15T17:00');
  assert.equal(localToInstant('2060-02-30T10:00'),null);assert.equal(localToInstant('2060-12-15T25:00'),null);assert.equal(localToInstant('bad'),null);
});
test('the Arabic readout names the weekday, day, month and 12-hour time in Makkah time',()=>{
  assert.equal(formatMakkahArabic('2026-12-15T17:00'),'الثلاثاء 15 ديسمبر، 5:00 م');
  assert.equal(formatMakkahArabic('2026-12-15T00:00'),'الثلاثاء 15 ديسمبر، 12:00 ص');
  assert.equal(formatMakkahArabic('2026-12-15T12:15'),'الثلاثاء 15 ديسمبر، 12:15 م');
  assert.equal(formatMakkahArabic('nonsense'),'');
});
test('times snap up to 15-minute steps and a time already on the step stays',()=>{
  assert.equal(roundUpToStep('2060-01-01T10:01'),'2060-01-01T10:15');assert.equal(roundUpToStep('2060-01-01T10:15'),'2060-01-01T10:15');
  assert.equal(roundUpToStep('2060-01-01T23:50'),'2060-01-02T00:00');
});
test('midnight, month and year boundaries move correctly when minutes are added',()=>{
  assert.equal(addMinutes('2060-12-31T23:30',60),'2061-01-01T00:30');assert.equal(addMinutes('2060-03-01T00:00',-1),'2060-02-29T23:59');
  assert.equal(minutesBetween('2060-01-01T10:00','2060-01-01T10:00'),0);
});
test('the end follows the start by the same duration unless it was set by hand',()=>{
  assert.equal(followEnd('2060-01-01T09:00','2060-01-02T10:00','2060-01-01T11:00',false),'2060-01-02T12:00');
  assert.equal(followEnd('2060-01-01T09:00','2060-01-02T10:00','2060-01-01T11:00',true),'2060-01-01T11:00');
  assert.equal(followEnd('','2060-01-02T10:00','2060-01-01T11:00',false),'2060-01-01T11:00');
});
test('defaults: a session starts with the offering and lasts an hour; registration opens now and closes at the offering start',()=>{
  assert.deepEqual(sessionDefaults('2060-05-01T09:00'),{starts_at:'2060-05-01T09:00',ends_at:'2060-05-01T10:00'});
  assert.equal(sessionEndFor('2060-05-01T23:30'),'2060-05-02T00:30');
  const now=Date.UTC(2060,4,1,6,7);assert.deepEqual(registrationDefaults(now,'2060-06-01T09:00'),{registration_opens_at:'2060-05-01T09:15',registration_closes_at:'2060-06-01T09:00'});
  assert.deepEqual(windowDefaults(7,now),{start:'2060-05-01T09:15',end:'2060-05-08T09:15'});
});
test('offering date errors: end before start, registration reversed, registration after the start, and the same minute',()=>{
  const t=(local:string)=>localToInstant(local)!;
  const errors=offeringDateErrors({starts:t('2060-01-10T09:00'),ends:t('2060-01-10T09:00'),opens:t('2060-01-05T09:00'),closes:t('2060-01-11T09:00')});
  assert.ok(errors.starts_at&&errors.ends_at,'same minute end is not after start');assert.match(errors.registration_closes_at!,/قبل بداية الدفعة/);
  assert.deepEqual(offeringDateErrors({starts:t('2060-01-10T09:00'),ends:t('2060-01-10T10:00'),opens:t('2060-01-05T09:00'),closes:t('2060-01-10T09:00')}),{});
  assert.ok(offeringDateErrors({opens:t('2060-01-05T09:00'),closes:t('2060-01-05T09:00')}).registration_opens_at);
});
test('a session outside the new dates is named with its title and time, with the way out',()=>{
  const sessions=[{title:'اللقاء الأول',starts_at:'2060-01-10T06:00:00Z',ends_at:'2060-01-10T07:00:00Z'},{title:'ملغاة',starts_at:'2050-01-01T00:00:00Z',ends_at:'2050-01-01T01:00:00Z',active:false}];
  const message=sessionOutsideMessage(sessions,Date.UTC(2060,0,11),Date.UTC(2060,0,12));
  assert.match(message!,/اللقاء الأول/);assert.match(message!,/انقل الجلسات/);assert.doesNotMatch(message!,/ملغاة/);
  assert.equal(sessionOutsideMessage(sessions,Date.UTC(2060,0,10,5),Date.UTC(2060,0,10,8)),null);
});
test('overlapping sessions are named; adjacency is allowed',()=>{
  const others=[{id:'a',title:'الجلسة أ',starts_at:'2060-01-10T06:00:00Z',ends_at:'2060-01-10T07:00:00Z'}];
  assert.match(overlapMessage({starts:Date.UTC(2060,0,10,6,30),ends:Date.UTC(2060,0,10,7,30)},others)!,/الجلسة أ/);
  assert.equal(overlapMessage({starts:Date.UTC(2060,0,10,7),ends:Date.UTC(2060,0,10,8)},others),null);
  assert.equal(overlapMessage({id:'a',starts:Date.UTC(2060,0,10,6),ends:Date.UTC(2060,0,10,7)},others),null);
});

const parent={id:'o1',version:1,course_id:'c1',starts_at:'2060-10-01T06:00:00Z',ends_at:'2060-10-01T12:00:00Z',registration_opens_at:'2060-09-01T06:00:00Z',registration_closes_at:'2060-10-01T06:00:00Z',delivery_mode:'online',location:'',price_halalas:0,capacity:10,attendance_threshold_bps:8000,completion_requirements:'x',currency:'SAR',status:'draft',occupied_seats:0,terms_version_id:null} as never;
const offeringContext:TrainingInputContext={entity:'offering',creating:false,offering:parent,sessions:[{id:'s1',version:1,offering_id:'o1',title:'جلسة اليوم الأول',starts_at:'2060-10-01T06:00:00Z',ends_at:'2060-10-01T08:00:00Z',active:true} as never]};
const offeringValues=(over:Record<string,string>={})=>({starts_at:'2060-10-01T09:00',ends_at:'2060-10-01T15:00',registration_opens_at:'2060-09-01T09:00',registration_closes_at:'2060-10-01T09:00',delivery_mode:'online',location:'',meeting_url:'https://zoom.us/j/123456789',price_sar:'0',capacity:'10',attendance_percent:'80',completion_requirements:'x',...over});
test('client validation names the stranded session; choosing to move the sessions with the offering removes the conflict',()=>{
  const moved=offeringValues({starts_at:'2060-10-05T09:00',ends_at:'2060-10-05T15:00',registration_closes_at:'2060-10-05T09:00'});
  const manual=validateTrainingInput({...moved,session_mode:'manual'},offeringContext,Date.UTC(2060,0,1));
  assert.match(manual.errors.starts_at,/جلسة اليوم الأول/);assert.match(manual.errors.starts_at,/انقل الجلسات/);
  const shifted=validateTrainingInput({...moved,session_mode:'shift'},offeringContext,Date.UTC(2060,0,1));
  assert.equal(shifted.errors.starts_at,undefined);assert.equal(shifted.errors.ends_at,undefined);
});
test('shifting cannot push a session past the new end; the message names it',()=>{
  const result=validateTrainingInput(offeringValues({starts_at:'2060-10-05T09:00',ends_at:'2060-10-05T10:00',registration_closes_at:'2060-10-05T09:00',session_mode:'shift'}),offeringContext,Date.UTC(2060,0,1));
  assert.match(result.errors.ends_at,/جلسة اليوم الأول/);
});
test('the server parser asks for a reschedule only when the start moved and the user chose to move the sessions',()=>{
  const form=(over:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries({entity:'offering',id:'20000000-0000-4000-8000-000000000001',expected_version:'3',course_id:'10000000-0000-4000-8000-000000000001',original_starts_at:'2060-10-01T06:00:00Z',original_ends_at:'2060-10-01T12:00:00Z',...offeringValues(),...over}))f.set(k,v);return f;};
  const unchanged=parseTrainingChange(form({session_mode:'shift'}),'save');assert.equal(unchanged.shiftParams,undefined);
  const moved=parseTrainingChange(form({starts_at:'2060-10-05T09:00',ends_at:'2060-10-05T15:00',registration_closes_at:'2060-10-05T09:00',session_mode:'shift'}),'save');
  assert.equal(moved.error,undefined);assert.equal(moved.shiftParams?.shift_sessions,true);assert.equal(moved.shiftParams?.expected_version,3);assert.equal(moved.shiftParams?.payload.id,'20000000-0000-4000-8000-000000000001');
  const manual=parseTrainingChange(form({starts_at:'2060-10-05T09:00',ends_at:'2060-10-05T15:00',registration_closes_at:'2060-10-05T09:00',session_mode:'manual'}),'save');assert.equal(manual.shiftParams,undefined);
  const bad=parseTrainingChange(form({starts_at:'2060-10-05T09:00',ends_at:'2060-10-05T09:00'}),'save');assert.match(bad.error!,/بعد البداية/);
});
