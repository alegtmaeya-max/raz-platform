'use server';
import {revalidatePath} from 'next/cache';
import {redirect} from 'next/navigation';
import {requireLearner,requireStaff} from '@/lib/access/server';
import {UUID_PATTERN} from '@/lib/training/validation';
import {productModulesEnabled} from './config';
import type {ProductResult} from './types';
const value=(f:FormData,k:string)=>typeof f.get(k)==='string'?String(f.get(k)).trim():'';
function failure(code?:string):ProductResult {
  return {error:code==='40001'?'تغيرت التذكرة. حدّث الصفحة قبل المحاولة مجددًا.':code==='54000'?'وصلت إلى الحد المؤقت للطلبات. تابع التذكرة القائمة أو حاول لاحقًا.':'تعذر تنفيذ الطلب. تحقق من البيانات والصلاحية وحالة التذكرة.'};
}
function refresh(id:string){revalidatePath('/help');revalidatePath('/admin/support');revalidatePath(`/help/${id}`);revalidatePath(`/admin/support/${id}`);}
export async function createTicket(_:ProductResult,form:FormData):Promise<ProductResult> {
  if(!productModulesEnabled())return failure();const {db}=await requireLearner();
  const id=value(form,'request_id'),subject=value(form,'subject'),body=value(form,'body');
  if(!UUID_PATTERN.test(id)||subject.length<3||subject.length>180||!body||body.length>6000)return failure();
  const {error}=await db.rpc('support_create',{request_id:id,subject,body});
  if(error)return failure(error.code);refresh(id);redirect(`/help/${id}`);
}
export async function claimTicket(_:ProductResult,form:FormData):Promise<ProductResult> {
  if(!productModulesEnabled())return failure();const {db}=await requireStaff('support.reply');
  const id=value(form,'ticket_id'),version=Number(value(form,'version'));
  if(!UUID_PATTERN.test(id)||!Number.isSafeInteger(version)||version<1)return failure();
  const {error}=await db.rpc('support_claim',{target_ticket:id,expected_version:version});
  if(error)return failure(error.code);refresh(id);redirect(`/admin/support/${id}`);
}
export async function replyTicket(_:ProductResult,form:FormData):Promise<ProductResult> {
  if(!productModulesEnabled())return failure();const staff=form.get('staff_view')==='true';
  const {db}=staff?await requireStaff('support.reply'):await requireLearner();
  const id=value(form,'ticket_id'),request=value(form,'request_id'),body=value(form,'body');
  if(!UUID_PATTERN.test(id)||!UUID_PATTERN.test(request)||!body||body.length>6000)return failure();
  const {error}=await db.rpc('support_reply',{target_ticket:id,request_id:request,body,staff_view:staff});
  if(error)return failure(error.code);refresh(id);return {message:'حُفظ الرد في التذكرة.'};
}
export async function transitionTicket(_:ProductResult,form:FormData):Promise<ProductResult> {
  if(!productModulesEnabled())return failure();const {db}=await requireStaff('support.reply');
  const id=value(form,'ticket_id'),operation=value(form,'operation'),reason=value(form,'reason'),version=Number(value(form,'version'));
  if(!UUID_PATTERN.test(id)||!['close','reopen','release'].includes(operation)||!Number.isSafeInteger(version)||version<1||reason.length<3||reason.length>500)return failure();
  const {error}=await db.rpc('support_transition',{target_ticket:id,operation,reason,expected_version:version});
  if(error)return failure(error.code);refresh(id);
  if(operation==='release')redirect('/admin/support');return {message:'حُدثت حالة التذكرة وسُجل سبب الإجراء.'};
}
