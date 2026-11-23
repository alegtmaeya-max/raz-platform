'use server';
import {revalidatePath} from 'next/cache';
import {requireLearner,requireStaff} from '@/lib/access/server';
import {UUID_PATTERN,fromMakkahInput,normalizeDigits} from '@/lib/training/validation';
import {productModulesEnabled} from './config';
import type {ProductResult} from './types';
const value=(f:FormData,k:string)=>typeof f.get(k)==='string'?String(f.get(k)).trim():'';
const integer=(f:FormData,k:string)=>{const v=normalizeDigits(value(f,k));return /^\d{1,6}$/.test(v)?Number(v):null;};
function fail(code?:string):ProductResult{
  if(code==='40001')return {error:'تغيرت المسودة أو المراجعة. حدّث الصفحة قبل إعادة المحاولة؛ النسخة الأحدث محفوظة.'};
  if(code==='23514')return {error:'لا يسمح الوضع الحالي بهذا الإجراء. تحقق من الموعد وحالة المراجعة وعدد مرات التسليم.'};
  if(code==='42501')return {error:'تعذر تأكيد الصلاحية. أعد الدخول وتحقق من إسناد الدفعة.'};
  return {error:'لم يُحفظ الطلب. تحقق من الحقول المطلوبة وحاول مجددًا.'};
}
function refresh(offering:string,assignment?:string){
  for(const root of [`/admin/operations/${offering}`,`/trainer/learning/${offering}`,`/my-courses/${offering}`]){
    revalidatePath(root);if(assignment)revalidatePath(`${root}/assignments/${assignment}`);
  }
  revalidatePath(`/admin/training/offerings/${offering}`);revalidatePath(`/my-courses/${offering}/learn`);
}
export async function publishAssignment(_:ProductResult,form:FormData):Promise<ProductResult>{
  if(!productModulesEnabled())return fail();const {db}=await requireStaff();
  const id=value(form,'request_id'),offering=value(form,'offering_id'),title=value(form,'title'),instructions=value(form,'instructions');
  const start=fromMakkahInput(value(form,'available_from')),due=fromMakkahInput(value(form,'due_at'));
  const maximum=integer(form,'max_score'),passing=integer(form,'pass_score'),attempts=integer(form,'max_submissions');
  if(!UUID_PATTERN.test(id)||!UUID_PATTERN.test(offering)||title.length<2||title.length>180||instructions.length<10||instructions.length>12000
    ||!start||!due||due<=start||maximum===null||maximum<1||maximum>1000||passing===null||passing>maximum||attempts===null||attempts<1||attempts>5||form.get('confirmed')!=='on')return fail();
  const {error}=await db.rpc('assignment_publish',{request_id:id,target_offering:offering,title,instructions,available_from:start,due_at:due,max_submissions:attempts,max_score:maximum,pass_score:passing});
  if(error)return fail(error.code);refresh(offering,id);return {message:'نُشر الواجب وحُفظت تعليماته وقواعده لهذه النسخة.'};
}
export async function writeAssignment(_:ProductResult,form:FormData):Promise<ProductResult>{
  if(!productModulesEnabled())return fail();const {db}=await requireLearner();
  const assignment=value(form,'assignment_id'),offering=value(form,'offering_id'),request=value(form,'request_id'),body=value(form,'body');
  const version=integer(form,'version'),draft=form.get('operation')==='draft';
  if(![assignment,offering,request].every(id=>UUID_PATTERN.test(id))||version===null||body.length>20000||(!draft&&!body))return fail();
  const {error}=await db.rpc('assignment_write',{target_assignment:assignment,request_id:request,body,expected_version:version,submit:!draft});
  if(error)return fail(error.code);refresh(offering,assignment);return {message:draft?'حُفظت المسودة. لم تُرسل للمراجعة بعد.':'حُفظت نسخة التسليم وأُرسلت للمراجعة.'};
}
export async function reviewAssignment(_:ProductResult,form:FormData):Promise<ProductResult>{
  if(!productModulesEnabled())return fail();const {db}=await requireStaff();
  const assignment=value(form,'assignment_id'),offering=value(form,'offering_id'),submission=value(form,'submission_id'),decision=value(form,'decision');
  const version=integer(form,'version'),score=decision==='revise'?null:integer(form,'score'),comment=value(form,'comment'),reason=value(form,'reason');
  if(![assignment,offering,submission].every(id=>UUID_PATTERN.test(id))||version===null||!['graded','revise'].includes(decision)||comment.length<3||comment.length>6000||reason.length<3||reason.length>500)return fail();
  if(decision==='graded'&&score===null)return {error:'أدخل الدرجة قبل حفظ التقييم.'};
  const {error}=await db.rpc('assignment_review',{target_submission:submission,expected_version:version,decision,score,comment,reason});
  if(error)return fail(error.code);refresh(offering,assignment);return {message:'حُفظت المراجعة مع الاحتفاظ بسجل التصحيحات.'};
}
export async function closeActivity(_:ProductResult,form:FormData):Promise<ProductResult>{
  if(!productModulesEnabled())return fail();const {db}=await requireStaff();
  const id=value(form,'activity_id'),offering=value(form,'offering_id'),kind=value(form,'kind'),reason=value(form,'reason');
  if(!UUID_PATTERN.test(id)||!UUID_PATTERN.test(offering)||!['assignment','feedback'].includes(kind)||reason.length<3||reason.length>500||form.get('confirmed')!=='on')return fail();
  const {error}=await db.rpc('activity_close',{kind,target_id:id,reason});
  if(error)return fail(error.code);refresh(offering,kind==='assignment'?id:undefined);return {message:'أُغلق استقبال المشاركات الجديدة، وبقي السجل السابق محفوظًا.'};
}
export async function publishFeedback(_:ProductResult,form:FormData):Promise<ProductResult>{
  if(!productModulesEnabled())return fail();const {db}=await requireStaff();
  const id=value(form,'request_id'),offering=value(form,'offering_id'),title=value(form,'title'),question=value(form,'question');
  const start=fromMakkahInput(value(form,'available_from')),end=fromMakkahInput(value(form,'available_until'));
  if(!UUID_PATTERN.test(id)||!UUID_PATTERN.test(offering)||title.length<2||title.length>180||question.length<5||question.length>500||!start||!end||end<=start||form.get('confirmed')!=='on')return fail();
  const {error}=await db.rpc('feedback_publish',{request_id:id,target_offering:offering,title,question,available_from:start,available_until:end});
  if(error)return fail(error.code);refresh(offering);return {message:'نُشر تقييم التجربة الاختياري.'};
}
export async function submitFeedback(_:ProductResult,form:FormData):Promise<ProductResult>{
  if(!productModulesEnabled())return fail();const {db}=await requireLearner();
  const id=value(form,'form_id'),offering=value(form,'offering_id'),rating=integer(form,'rating');
  if(!UUID_PATTERN.test(id)||!UUID_PATTERN.test(offering)||rating===null||rating<1||rating>5)return fail();
  const {error}=await db.rpc('feedback_submit',{target_form:id,rating});
  if(error)return fail(error.code);refresh(offering);return {message:'شكرًا لمشاركتك. حُفظ تقييمك.'};
}
