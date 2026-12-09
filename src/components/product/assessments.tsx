import { requireLearner,requireStaff } from '@/lib/access/server';
import { ActionForm } from './action-form';
import { AssessmentEditor } from './assessment-editor';
import { closeAssessment,startAssessment,submitAssessment } from '@/lib/product/assessment-actions';
import { formatMakkahDate } from '@/lib/catalog-data';
import Link from 'next/link';
import { activityRoot } from '@/lib/product/activity-types';
import { ActivityDelete,ActivityEdit } from './activity-edit';
type Question={text:string;choices:string[];correct?:number};
type Assessment={id:string;title:string;instructions:string;duration_minutes:number;max_attempts:number;pass_bps:number;available_from:string;available_until:string;is_open:boolean;version?:number;instructions_edited_at?:string|null;learner_work?:boolean;question_count:number;questions:Question[]};
type Attempt={id:string;assessment_id:string;enrollment_id:string;attempt_number:number;deadline:string;status:'in_progress'|'submitted'|'expired';correct_count:number|null;total_count:number|null;passed:boolean|null;draft:{answers:(number|null)[];version:number;updated_at:string}|null};
type Workspace={can_edit:boolean;assessments:Assessment[];attempts:Attempt[]};
export async function Assessments({offering,portal,learners=[],resultsPortal='admin'}:{offering:string;portal:'learner'|'staff';learners?:{id:string;full_name:string}[];resultsPortal?:'admin'|'trainer'}) {
  const {db}=portal==='learner'?await requireLearner():await requireStaff();
  const {data,error}=await db.rpc('assessment_workspace',{target_offering:offering,learner_only:portal==='learner'});
  if(error||!data||!Array.isArray(data.assessments)||!Array.isArray(data.attempts))throw new Error('Assessments unavailable');
  const workspace=data as Workspace,now=Date.now();
  return <section className="panel product-shell" id="assessments"><h2>الاختبارات التعليمية</h2><p className="hint">هذه اختبارات لقياس التعلم. نتائجها لا تصدر شهادة تلقائيًا ولا تغير متطلبات التسجيل المعتمدة.</p>
    {!workspace.assessments.length&&<p>لا توجد اختبارات متاحة حاليًا.</p>}
    {workspace.assessments.map(a=>{const attempts=workspace.attempts.filter(t=>t.assessment_id===a.id);const current=attempts.find(t=>t.status==='in_progress');const available=a.is_open&&Date.parse(a.available_from)<=now&&Date.parse(a.available_until)>now;
      return <article className="product-card" key={a.id}><h3>{a.title}</h3><p className="product-text">{a.instructions}</p>{!workspace.can_edit&&a.instructions_edited_at&&<p className="product-edited" role="note">عُدّلت التعليمات في {formatMakkahDate(a.instructions_edited_at,true)}.</p>}<p>{a.question_count} أسئلة · {a.duration_minutes} دقيقة · حد الاجتياز {a.pass_bps/100}% · أقصى عدد للمحاولات {a.max_attempts}</p><p>الإتاحة: {formatMakkahDate(a.available_from,true)} — {formatMakkahDate(a.available_until,true)}</p>
        {attempts.length>0&&<ul>{attempts.map(t=><li key={t.id}>{workspace.can_edit&&`${learners.find(l=>l.id===t.enrollment_id)?.full_name??'تسجيل سابق'} — `}المحاولة {t.attempt_number}: {t.status==='expired'?'انتهت المهلة':t.status==='in_progress'?'جارية':`${t.correct_count} من ${t.total_count} — ${t.passed?'اجتاز':'لم يجتز'}`}</li>)}</ul>}
        {workspace.can_edit?<><p><Link href={`${activityRoot(offering,resultsPortal)}/results/assessment/${a.id}`}>عرض نتائج المتدربين وتنزيلها</Link></p><ActivityEdit kind="assessment" offering={offering} learnerWork={Boolean(a.learner_work)} item={{id:a.id,version:a.version??1,title:a.title,instructions:a.instructions,available_from:a.available_from,available_until:a.available_until,duration_minutes:a.duration_minutes,max_attempts:a.max_attempts,pass_bps:a.pass_bps,questions:a.questions}}/><ActivityDelete kind="assessment" offering={offering} id={a.id} version={a.version??1} learnerWork={Boolean(a.learner_work)}/><details><summary>مراجعة أسئلة النسخة المنشورة</summary>{a.questions.map((q,i)=><p key={i}>{i+1}. {q.text} — الإجابة الصحيحة: {q.choices[q.correct??0]}</p>)}</details>
          {a.is_open&&<ActionForm action={closeAssessment} label="إغلاق المحاولات الجديدة"><input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="assessment_id" value={a.id}/><label>سبب الإغلاق<input name="reason" required minLength={3} maxLength={500}/></label></ActionForm>}</>
        :current&&a.questions.length?<><p role="status">موعد التسليم: {formatMakkahDate(current.deadline,true)}. تبدأ المهلة فور بدء المحاولة وتستمر عند مغادرة الصفحة. استخدم «حفظ المسودة» لحفظ إجاباتك قبل المغادرة، ثم سلم الإجابات نهائيًا قبل الموعد.</p>
          {current.draft&&<p>آخر حفظ: {formatMakkahDate(current.draft.updated_at,true)}</p>}
          <ActionForm key={`${current.id}:${current.draft?.version??0}`} action={submitAssessment} label="تسليم الإجابات نهائيًا"><input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="attempt_id" value={current.id}/><input type="hidden" name="question_count" value={a.questions.length}/><input type="hidden" name="draft_version" value={current.draft?.version??0}/>
            {a.questions.map((q,i)=><fieldset className="product-card" key={i}><legend>{i+1}. {q.text}</legend>{q.choices.map((choice,n)=><label className="product-check" key={n}><input type="radio" name={`answer_${i}`} value={n} defaultChecked={current.draft?.answers[i]===n} required/>{choice}</label>)}</fieldset>)}
            <button className="button secondary" type="submit" name="operation" value="draft" formNoValidate>حفظ المسودة</button>
          </ActionForm></>:available&&attempts.length<a.max_attempts?<ActionForm action={startAssessment} label={attempts.length?'بدء محاولة جديدة':'بدء الاختبار'}><input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="assessment_id" value={a.id}/><p>يبدأ احتساب الوقت عند الضغط على الزر. التسليم نهائي لهذه المحاولة.</p></ActionForm>:<p>{attempts.length>=a.max_attempts?'استُخدمت جميع المحاولات المسموحة.':'بدء الاختبار غير متاح حاليًا.'}</p>}
      </article>;
    })}
    {workspace.can_edit&&<details><summary>إنشاء اختبار تعليمي</summary><AssessmentEditor offering={offering} now={new Date(now).toISOString()}/></details>}
  </section>;
}
