import {randomUUID} from 'node:crypto';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {requireLearner,requireStaff} from '@/lib/access/server';
import {UUID_PATTERN} from '@/lib/training/validation';
import {productModulesEnabled} from '@/lib/product/config';
import {createTicket,claimTicket,replyTicket,transitionTicket} from '@/lib/product/support-actions';
import {formatMakkahDate} from '@/lib/catalog-data';
import {ActionForm} from './action-form';
type Ticket={id:string;subject:string;status:'open'|'waiting'|'closed';version:number;created_at:string;assigned_to_me:boolean;unassigned:boolean};
type Detail=Ticket&{messages:{id:string;staff_reply:boolean;body:string;created_at:string}[]};
const status={open:'مفتوحة',waiting:'بانتظار رد صاحب التذكرة',closed:'مغلقة'};
export async function SupportList({staff=false,before}:{staff?:boolean;before?:string}) {
  if(!productModulesEnabled()||(before&&!UUID_PATTERN.test(before)))notFound();
  const {db}=staff?await requireStaff('support.reply'):await requireLearner();
  const {data,error}=await db.rpc('support_list',{staff_view:staff,before_id:before??null});
  if(error||!Array.isArray(data))throw new Error('Support list unavailable');
  const items=data.slice(0,50) as Ticket[],root=staff?'/admin/support':'/help';
  return <div className="product-shell"><h1>{staff?'مساحة الدعم':'تذاكر الدعم'}</h1><p>{staff?'قائمة الانتظار والتذاكر المسندة إليك. استلم التذكرة لقراءة رسائلها والرد عليها.':'تابع طلباتك وردود فريق الدعم هنا. لا ترسل كلمة المرور أو رموز التحقق أو معلومات الدفع السرية.'}</p>
    {!staff&&<section className="panel"><h2>فتح تذكرة</h2><ActionForm action={createTicket} label="إرسال التذكرة"><input name="request_id" type="hidden" value={randomUUID()}/><label>موضوع الطلب<input name="subject" required minLength={3} maxLength={180}/></label><label>تفاصيل الطلب<textarea name="body" required maxLength={6000} rows={5}/></label></ActionForm></section>}
    <section className="panel"><h2>{staff?'قائمة التذاكر':'تذاكري'}</h2>{!items.length&&<p>لا توجد تذاكر في هذه الصفحة.</p>}{items.map(t=><article key={t.id} className="product-card"><h3>{t.subject}</h3><p>{status[t.status]} · {formatMakkahDate(t.created_at,true)}</p>{staff&&t.unassigned?<ActionForm action={claimTicket} label="استلام التذكرة"><input name="ticket_id" type="hidden" value={t.id}/><input name="version" type="hidden" value={t.version}/></ActionForm>:<Link href={`${root}/${t.id}`}>عرض التذكرة</Link>}</article>)}</section>
    <nav aria-label="صفحات تذاكر الدعم">{before&&<Link href={root}>بداية القائمة</Link>}{data.length>50&&<p><Link href={`${root}?before=${items[items.length-1].id}`}>الصفحة التالية</Link></p>}</nav>
  </div>;
}
export async function SupportDetail({id,staff=false}:{id:string;staff?:boolean}) {
  if(!productModulesEnabled()||!UUID_PATTERN.test(id))notFound();const {db}=staff?await requireStaff('support.reply'):await requireLearner();
  const {data,error}=await db.rpc('support_read',{target_ticket:id,staff_view:staff});
  if(error?.code==='42501'||!data)notFound();if(error||!Array.isArray(data.messages))throw new Error('Support ticket unavailable');
  const t=data as Detail;
  return <div className="product-shell"><Link href={staff?'/admin/support':'/help'}>قائمة التذاكر</Link><h1>{t.subject}</h1><p>الحالة: {status[t.status]}</p><section className="panel" aria-label="مراسلات التذكرة">{t.messages.map(m=><article key={m.id} className="product-card"><h2>{m.staff_reply?'فريق الدعم':'صاحب التذكرة'}</h2><p className="hint">{formatMakkahDate(m.created_at,true)}</p><p className="product-text">{m.body}</p></article>)}</section>
    {t.status!=='closed'&&<section className="panel"><h2>إضافة رد</h2><ActionForm key={t.version} action={replyTicket} label="حفظ الرد"><input name="ticket_id" type="hidden" value={id}/><input name="request_id" type="hidden" value={randomUUID()}/><input name="staff_view" type="hidden" value={String(staff)}/><label>نص الرد<textarea name="body" required maxLength={6000} rows={5}/></label></ActionForm></section>}
    {staff&&<section className="panel"><h2>إدارة التذكرة</h2><ActionForm key={t.version} action={transitionTicket} label="تنفيذ الإجراء"><input name="ticket_id" type="hidden" value={id}/><input name="version" type="hidden" value={t.version}/><label>الإجراء<select name="operation">{t.status==='closed'?<option value="reopen">إعادة فتح التذكرة</option>:<><option value="close">إغلاق التذكرة</option><option value="release">إعادتها إلى قائمة الانتظار</option></>}</select></label><label>سبب الإجراء<input name="reason" required minLength={3} maxLength={500}/></label></ActionForm></section>}
  </div>;
}
