import {requireStaff} from '@/lib/access/server';
import {UUID_PATTERN} from '@/lib/training/validation';
import {productModulesEnabled} from '@/lib/product/config';
import {learningCsv,type LearningReport} from '@/lib/product/report';
export const dynamic='force-dynamic';
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
  if(!productModulesEnabled()||!UUID_PATTERN.test(id))return new Response(null,{status:404,headers});
  const {db}=await requireStaff();
  const {data,error}=await db.rpc('learning_report',{target_offering:id});
  if(error?.code==='42501')return new Response(null,{status:403,headers});
  if(error||!data||!Array.isArray(data.rows))return new Response('تعذر استخراج التقرير',{status:503,headers});
  // The download is recorded before the file is handed out, so a file never leaves unlogged.
  const logged=await db.rpc('learning_export_log',{kind:'report',target_id:id,row_count:data.rows.length});
  if(logged.error?.code==='42501')return new Response(null,{status:403,headers});
  if(logged.error?.code==='PT429')return new Response('تجاوزت حد التنزيلات المؤقت. أعد المحاولة بعد دقائق.',{status:429,headers});
  if(logged.error)return new Response('تعذر تسجيل التنزيل في سجل التدقيق، لذا لم يُصدَّر الملف.',{status:503,headers});
  return new Response(learningCsv(data as LearningReport),{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="raz-learning-${id}.csv"`}});
}
