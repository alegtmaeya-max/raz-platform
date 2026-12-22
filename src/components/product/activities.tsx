import Link from 'next/link';
import {requireLearner,requireStaff} from '@/lib/access/server';
import {formatMakkahDate} from '@/lib/catalog-data';
import {activityRoot,type ActivityPortal,type ActivityWorkspace} from '@/lib/product/activity-types';
import {submitFeedback} from '@/lib/product/activity-actions';
import {ActionForm} from './action-form';
import {AssignmentCreate,FeedbackCreate,ActivityClose} from './activity-forms';
import {ActivityDelete,ActivityEdit} from './activity-edit';
export async function Activities({offering,portal}:{offering:string;portal:ActivityPortal}){
  const {db}=portal==='learner'?await requireLearner():await requireStaff();
  const {data,error}=await db.rpc('activity_workspace',{target_offering:offering,learner_only:portal==='learner'});
  if(error||!data||!Array.isArray(data.assignments)||!Array.isArray(data.feedback))throw new Error('Learning activities unavailable');
  const w=data as ActivityWorkspace,now=Date.now(),root=activityRoot(offering,portal);
  return <><section className="panel product-shell" id="assignments"><h2>الواجبات</h2><p className="hint">تقييم الواجب يوضح نتيجة هذا النشاط؛ لا يصدر شهادة تلقائيًا ولا يغير شروط التسجيل.</p>
    {!w.assignments.length&&<p>لا توجد واجبات متاحة حاليًا.</p>}{w.assignments.map(a=><article className="product-card" key={a.id}><h3>{a.title}</h3><p>موعد التسليم: {formatMakkahDate(a.due_at,true)}، الدرجة الكاملة {a.max_score}، الاجتياز {a.pass_score}</p>{!a.is_open&&<p>استقبال التسليمات مغلق.</p>}<Link className="button secondary" href={`${root}/assignments/${a.id}`}>{w.can_edit?'التعليمات والتسليمات والمراجعة':'عرض الواجب وتسليمه'}</Link></article>)}
    {w.can_edit&&<details><summary>إضافة واجب نصي</summary><AssignmentCreate offering={offering}/></details>}
  </section><section className="panel product-shell" id="feedback"><h2>تقييم تجربة المتدرب</h2><p>المشاركة اختيارية تمامًا، ولا تؤثر على التسجيل أو الدرجة أو الشهادة.</p>
    {!w.feedback.length&&<p>لا يوجد تقييم تجربة متاح حاليًا.</p>}{w.feedback.map(f=><article className="product-card" key={f.id}><h3>{f.title}</h3><p>{f.question}</p>{!w.can_edit&&f.instructions_edited_at&&<p className="product-edited" role="note">عُدّل السؤال في {formatMakkahDate(f.instructions_edited_at,true)}.</p>}<p className="hint">من {formatMakkahDate(f.available_from,true)} إلى {formatMakkahDate(f.available_until,true)}</p>
      {w.can_edit?<><p>عدد الاستجابات: {f.summary?.responses??0}، المتوسط: {f.summary?.average===null?'لا توجد استجابات':`${Number(f.summary?.average).toLocaleString('ar-SA-u-nu-latn',{maximumFractionDigits:2})} من 5`}</p><ul>{f.summary?.distribution.map((n,i)=><li key={i}>التقييم {i+1}: {n} استجابة</li>)}</ul><p><Link href={`${root}/results/feedback/${f.id}`}>عرض توزيع التقييمات وتنزيله</Link></p><ActivityEdit kind="feedback" offering={offering} learnerWork={(f.summary?.responses??0)>0} item={{id:f.id,version:f.version??1,title:f.title,question:f.question,available_from:f.available_from,available_until:f.available_until}}/><ActivityDelete kind="feedback" id={f.id} closed={!f.is_open}/>{f.is_open&&<ActivityClose kind="feedback" id={f.id} offering={offering}/>}</>
      :f.own_rating!==null?<p role="status">تقييمك المحفوظ: {f.own_rating} من 5.</p>
      :f.is_open&&Date.parse(f.available_from)<=now&&Date.parse(f.available_until)>now?<ActionForm action={submitFeedback} label="إرسال التقييم نهائيًا" confirm={{ title: 'إرسال التقييم نهائيًا؟', lead: 'لا يمكن تغيير إجابتك بعد الإرسال.', effects: ['تعرض لوحة الفريق النتائج مجمعة دون أسماء.'], confirmLabel: 'إرسال التقييم', tone: 'primary' }}><input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="form_id" value={f.id}/><p className="hint">يُحفظ تقييمك مرتبطًا بتسجيلك لمنع التكرار. تعرض لوحة الفريق النتائج مجمعة دون أسماء؛ لا يمكن تغيير الإجابة بعد إرسالها.</p><label>تقييمك<select name="rating" required defaultValue=""><option value="" disabled>اختر تقييمًا</option>{['منخفض جدًا','منخفض','متوسط','مرتفع','مرتفع جدًا'].map((label,i)=><option key={label} value={i+1}>{i+1} — {label}</option>)}</select></label></ActionForm>:<p>استقبال التقييمات غير متاح حاليًا.</p>}
    </article>)}{w.can_edit&&<details><summary>نشر سؤال تقييم اختياري</summary><FeedbackCreate offering={offering}/></details>}
  </section></>;
}
