'use server';
import { revalidatePath } from 'next/cache';
import { requireLearner, requireStaff } from '@/lib/access/server';
import { fromMakkahInput, UUID_PATTERN } from '@/lib/training/validation';
import { productModulesEnabled } from './config';
import type { ProductResult } from './types';

const text = (form: FormData, name: string) => typeof form.get(name)==='string'?String(form.get(name)).trim():'';
const unavailable = (): ProductResult => ({error:'تعذر تنفيذ الطلب. تحقق من الصلاحية والبيانات وفترة الإتاحة وحد المحاولات.'});
function refresh(offering: string) {
  revalidatePath(`/my-courses/${offering}/learn`);
  revalidatePath(`/admin/operations/${offering}`);revalidatePath(`/admin/training/offerings/${offering}`);
  revalidatePath(`/trainer/learning/${offering}`);
}
export async function publishAssessment(_: ProductResult, form: FormData): Promise<ProductResult> {
  if(!productModulesEnabled())return unavailable();
  const {db}=await requireStaff();
  const offering=text(form,'offering_id'),title=text(form,'title'),instructions=text(form,'instructions');
  const duration=Number(text(form,'duration_minutes')),attempts=Number(text(form,'max_attempts')),pass=Number(text(form,'pass_percent'));
  const start=fromMakkahInput(text(form,'available_from')),end=fromMakkahInput(text(form,'available_until'));
  const count=Number(text(form,'question_count'));
  if(!UUID_PATTERN.test(offering)||title.length<2||title.length>180||instructions.length>4000||!start||!end||end<=start||form.get('confirmed')!=='on'
    ||!Number.isInteger(count)||count<1||count>30||!Number.isInteger(duration)||duration<1||duration>180
    ||!Number.isInteger(attempts)||attempts<1||attempts>5||!Number.isInteger(pass)||pass<0||pass>100)return unavailable();
  const questions=[];
  for(let i=0;i<count;i++) {
    const question=text(form,`question_${i}`),choices=form.getAll(`choice_${i}`).map(v=>typeof v==='string'?v.trim():'');
    const correct=Number(text(form,`correct_${i}`));
    if(question.length<2||question.length>2000||choices.length<2||choices.length>6||choices.some(v=>!v||v.length>500)||new Set(choices).size!==choices.length||!Number.isInteger(correct)||correct<0||correct>=choices.length)return unavailable();
    questions.push({text:question,choices,correct});
  }
  const {error}=await db.rpc('assessment_publish',{target_offering:offering,title,instructions,questions,duration_minutes:duration,max_attempts:attempts,pass_bps:pass*100,available_from:start,available_until:end});
  if(error)return unavailable();refresh(offering);return {message:'نُشر الاختبار. أسئلته ومعاييره محفوظة ولا تتغير بعد النشر.'};
}
export async function closeAssessment(_: ProductResult,form:FormData):Promise<ProductResult> {
  if(!productModulesEnabled())return unavailable();const {db}=await requireStaff();
  const id=text(form,'assessment_id'),offering=text(form,'offering_id'),reason=text(form,'reason');
  if(!UUID_PATTERN.test(id)||!UUID_PATTERN.test(offering)||reason.length<3||reason.length>500)return unavailable();
  const {error}=await db.rpc('assessment_close',{target_assessment:id,reason});
  if(error)return unavailable();refresh(offering);return {message:'أُغلق بدء المحاولات الجديدة. تستمر المحاولات الجارية حتى مواعيد تسليمها.'};
}
export async function startAssessment(_: ProductResult,form:FormData):Promise<ProductResult> {
  if(!productModulesEnabled())return unavailable();const {db}=await requireLearner();
  const id=text(form,'assessment_id'),offering=text(form,'offering_id');
  if(!UUID_PATTERN.test(id)||!UUID_PATTERN.test(offering))return unavailable();
  const {error}=await db.rpc('assessment_start',{target_assessment:id});
  if(error)return unavailable();refresh(offering);return {message:'بدأت المحاولة. راجع موعد التسليم وأجب عن جميع الأسئلة.'};
}
export async function submitAssessment(_:ProductResult,form:FormData):Promise<ProductResult> {
  if(!productModulesEnabled())return unavailable();const {db}=await requireLearner();
  const id=text(form,'attempt_id'),offering=text(form,'offering_id'),count=Number(text(form,'question_count'));
  if(!UUID_PATTERN.test(id)||!UUID_PATTERN.test(offering)||!Number.isInteger(count)||count<1||count>30)return unavailable();
  const draft=form.get('operation')==='draft',version=Number(text(form,'draft_version')),answers=[];
  for(let i=0;i<count;i++){const answer=text(form,`answer_${i}`);if(draft&&answer===''){answers.push(null);continue;}if(!/^[0-5]$/.test(answer))return {error:'أجب عن جميع الأسئلة قبل التسليم.'};answers.push(Number(answer));}
  if(draft){
    if(!Number.isSafeInteger(version)||version<0)return unavailable();
    const {error}=await db.rpc('assessment_save_draft',{target_attempt:id,answers,expected_version:version});
    if(error)return {error:error.code==='40001'?'تغيرت المسودة في نافذة أخرى. حدّث الصفحة قبل الحفظ.':'تعذر حفظ المسودة. تحقق من المهلة والاتصال.'};
    refresh(offering);return {message:'حُفظت المسودة. يمكنك استعادتها عند فتح المحاولة قبل انتهاء المهلة.'};
  }
  const {data,error}=await db.rpc('assessment_submit',{target_attempt:id,answers});
  if(error||!data)return unavailable();refresh(offering);
  return {message:data.status==='expired'?'انتهت مهلة المحاولة ولم تُحتسب الإجابات المتأخرة.':'حُفظت الإجابات والنتيجة النهائية لهذه المحاولة.'};
}
