import Link from 'next/link';
import {notFound} from 'next/navigation';
import {requireLearner,requireStaff} from '@/lib/access/server';
import {UUID_PATTERN} from '@/lib/training/validation';
import {formatMakkahDate} from '@/lib/catalog-data';
import {productModulesEnabled} from '@/lib/product/config';
import {activityRoot,type ActivityPortal,type AssignmentDetail,type Submission,type SubmissionSummary,type AssignmentReview} from '@/lib/product/activity-types';
import {writeAssignment,reviewAssignment} from '@/lib/product/activity-actions';
import {ActionForm} from './action-form';
import {ActivityClose} from './activity-forms';
import {FileAttachments} from './file-attachments';
import {listFiles} from '@/lib/product/files';
import {stableSubmissionId} from '@/lib/product/file-types';
import {numberAr,sortKey,statusFilter,type ActivityResults} from '@/lib/product/results';
import {ResultsView} from './results-view';
import {ActivityEdit,ActivityDelete} from './activity-edit';

function Reviews({reviews,maximum,passing,staff=false}:{reviews:AssignmentReview[];maximum:number;passing:number;staff?:boolean}){
  return <>{!reviews.length?<p>بانتظار المراجعة.</p>:reviews.map((r,i)=><section key={r.version} className="product-card"><h3>المراجعة {r.version}{i===reviews.length-1?' — الحالية':' — سابقة'}</h3><p>{r.decision==='revise'?'مطلوب تعديل وإعادة تقديم':`${r.score} من ${maximum} — ${r.score!==null&&r.score>=passing?'اجتاز الواجب':'لم يجتز الواجب'}`}</p><p className="product-text">{r.comment}</p>{staff&&r.reason&&<p>سبب الإجراء: {r.reason}</p>}<p className="hint">{formatMakkahDate(r.created_at,true)}</p></section>)}</>;
}
export async function AssignmentPage({offering,assignment,portal,before,submission,sort,status}:{offering:string;assignment:string;portal:ActivityPortal;before?:string;submission?:string;sort?:string;status?:string}){
  if(!productModulesEnabled()||![offering,assignment,...(before?[before]:[]),...(submission?[submission]:[])].every(id=>UUID_PATTERN.test(id)))notFound();
  const access=portal==='learner'?await requireLearner():await requireStaff(portal==='admin'?'learning.manage':'trainer.portal');
  const {db}=access;
  const {data,error}=await db.rpc('assignment_detail',{target_assignment:assignment,learner_only:portal==='learner'});
  if(error?.code==='42501'||error?.code==='22023')notFound();
  if(error||!data||!data.assignment||!Array.isArray(data.submissions))throw new Error('Assignment unavailable');
  const detail=data as AssignmentDetail,a=detail.assignment;
  if(a.offering_id!==offering||(portal!=='learner'&&!detail.can_edit))notFound();
  const root=activityRoot(offering,portal),path=`${root}/assignments/${assignment}`;
  let queue:SubmissionSummary[]=[],selected:Submission|null=null;
  if(detail.can_edit){
    const results=await Promise.all([db.rpc('assignment_queue',{target_assignment:assignment,before_id:before??null}),submission?db.rpc('assignment_submission_read',{target_assignment:assignment,target_submission:submission}):Promise.resolve(null)]);
    if(results[0].error||!Array.isArray(results[0].data))throw new Error('Submission queue unavailable');queue=results[0].data;
    if(results[1]){if(results[1].error?.code==='22023'||results[1].error?.code==='42501')notFound();if(results[1].error||!results[1].data)throw new Error('Submission unavailable');selected=results[1].data as Submission;}
  }
  let results:ActivityResults|null=null;
  if(detail.can_edit){
    const response=await db.rpc('activity_results',{kind:'assignment',target_id:assignment});
    if(response.error||!response.data)throw new Error('Assignment results unavailable');
    results=response.data as ActivityResults;
  }
  const latest=detail.submissions[0],lastReview=selected?.reviews.at(-1);
  // One stable id per learner, assignment and attempt, so files uploaded before submitting survive refreshes.
  const request=portal==='learner'&&detail.can_submit?await stableSubmissionId(assignment,access.context.user_id,(latest?.attempt_number??0)+1):'';
  const draftFiles=request?await listFiles(db,'submission',request):[];
  const submissionFiles=new Map<string,Awaited<ReturnType<typeof listFiles>>>();
  if(portal==='learner')for(const s of detail.submissions)submissionFiles.set(s.id,await listFiles(db,'submission',s.id));
  const selectedFiles=selected?await listFiles(db,'submission',selected.id):[];
  return <div className="product-shell"><Link href={portal==='learner'?`${root}/learn`:root}>العودة إلى مساحة التعلم</Link><h1>{a.title}</h1>
    <section className="panel"><h2>تعليمات الواجب</h2><p className="product-text">{a.instructions}</p>
      {portal==='learner'&&a.instructions_edited_at&&<p className="product-edited" role="note">عُدّلت التعليمات في {formatMakkahDate(a.instructions_edited_at,true)}. اقرأها مجددًا قبل التسليم.</p>}
      <dl className="product-facts"><div><dt>بداية الإتاحة</dt><dd>{formatMakkahDate(a.available_from,true)}</dd></div><div><dt>آخر موعد للتسليم</dt><dd>{formatMakkahDate(a.due_at,true)}</dd></div><div><dt>الدرجة الكاملة</dt><dd>{numberAr(a.max_score)}</dd></div><div><dt>درجة الاجتياز</dt><dd>{numberAr(a.pass_score)}</dd></div><div><dt>الحد الأقصى لنسخ التسليم</dt><dd>{numberAr(a.max_submissions)}</dd></div></dl><p className="hint">جميع المواعيد بتوقيت مكة. النتيجة تخص هذا الواجب ولا تعني إصدار شهادة.</p>{!a.is_open&&<p role="status">استقبال التسليمات مغلق.</p>}{detail.can_edit&&a.is_open&&<ActivityClose kind="assignment" id={assignment} offering={offering}/>}
      {detail.can_edit&&results&&<><ActivityEdit kind="assignment" offering={offering} learnerWork={results.learner_work} item={{id:assignment,version:a.version??1,title:a.title,instructions:a.instructions,available_from:a.available_from,due_at:a.due_at,max_submissions:a.max_submissions,max_score:a.max_score,pass_score:a.pass_score}}/><ActivityDelete kind="assignment" offering={offering} id={assignment} version={a.version??1} learnerWork={results.learner_work}/></>}</section>
    {detail.can_edit&&results&&<ResultsView offering={offering} results={results} portal={portal} sort={sortKey(sort)} status={statusFilter('assignment',status)}/>}
    {!detail.can_edit&&<>
      {detail.can_submit?<section className="panel"><h2>{latest?'إعادة تقديم الواجب':'إجابة الواجب'}</h2><p>احفظ المسودة قبل مغادرة الصفحة. يمكنك إرفاق ملفات (حتى 5) قبل التسليم؛ بعد التسليم تثبت مع النسخة ولا يمكن تغييرها. تصل الإجابة للمراجع عند الضغط على «تسليم الواجب»؛ بعد ذلك تبقى نسخة التسليم ثابتة.</p>{detail.draft&&<p>آخر حفظ للمسودة: {formatMakkahDate(detail.draft.updated_at,true)}</p>}
        <FileAttachments purpose="submission" parent={assignment} files={draftFiles} canUpload submissionRequest={request} limit={5}/>
        <ActionForm key={detail.draft?.version??0} action={writeAssignment} label="تسليم الواجب"><input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="assignment_id" value={assignment}/><input type="hidden" name="request_id" value={request}/><input type="hidden" name="version" value={detail.draft?.version??0}/><label>نص الإجابة<textarea name="body" rows={12} maxLength={20000} required defaultValue={detail.draft?.body??''}/></label><button className="button secondary" type="submit" name="operation" value="draft" formNoValidate>حفظ المسودة</button></ActionForm>
      </section>:<section className="panel"><h2>حالة التسليم</h2><p>{!a.is_open||Date.parse(a.due_at)<=Date.now()?'انتهت فترة استقبال التسليمات.':latest&&!latest.reviews.length?'تسليمك بانتظار المراجعة.':latest&&latest.reviews.at(-1)?.decision==='graded'?'اكتملت مراجعة نسختك الحالية.':'إعادة التقديم غير متاحة وفق الموعد أو عدد النسخ المسموح.'}</p></section>}
      <section className="panel"><h2>نسخ التسليم والمراجعات</h2>{!detail.submissions.length?<p>لم ترسل نسخة للمراجعة بعد.</p>:detail.submissions.map(s=><article className="product-card" key={s.id}><h3>التسليم {s.attempt_number}</h3><p className="hint">{formatMakkahDate(s.submitted_at,true)}</p><details><summary>عرض النص الذي سُلّم</summary><p className="product-text">{s.body}</p></details><FileAttachments purpose="submission" parent={s.id} files={submissionFiles.get(s.id)??[]} canUpload={false} limit={5}/><Reviews reviews={s.reviews} maximum={a.max_score} passing={a.pass_score}/></article>)}</section>
    </>}
    {detail.can_edit&&<><section className="panel"><h2>آخر نسخة لكل متدرب</h2>{!queue.length?<p>لا توجد تسليمات في هذه الصفحة.</p>:<div className="product-table-wrap"><table className="product-table"><thead><tr><th scope="col">المتدرب</th><th scope="col">النسخة</th><th scope="col">الحالة</th><th scope="col">المراجعة</th></tr></thead><tbody>{queue.slice(0,50).map(s=><tr key={s.id}><td>{s.full_name||'متدرب بلا اسم'}</td><td>{s.attempt_number}</td><td>{!s.review?'بانتظار المراجعة':s.review.decision==='revise'?'مطلوب تعديل':`${s.review.score} من ${a.max_score}`}</td><td><Link href={`${path}?submission=${s.id}${before?`&before=${before}`:''}`}>عرض تسليم {s.full_name||'المتدرب'}</Link></td></tr>)}</tbody></table></div>}
      <nav aria-label="صفحات تسليمات الواجب">{before&&<Link href={path}>بداية القائمة</Link>}{queue.length>50&&<p><Link href={`${path}?before=${queue[49].id}`}>الصفحة التالية</Link></p>}</nav></section>
      {selected&&<section className="panel"><h2>تسليم {selected.full_name||'المتدرب'} — النسخة {selected.attempt_number}</h2><nav aria-label="نسخ تسليم المتدرب"><ul>{selected.history?.map(s=><li key={s.id}><Link aria-current={s.id===selected.id?'page':undefined} href={`${path}?submission=${s.id}`}>النسخة {s.attempt_number} — {formatMakkahDate(s.submitted_at,true)}</Link></li>)}</ul></nav><p className="product-text">{selected.body}</p><FileAttachments purpose="submission" parent={selected.id} files={selectedFiles} canUpload={false} limit={5}/><Reviews staff reviews={selected.reviews} maximum={a.max_score} passing={a.pass_score}/>
        {selected.is_latest?<details open={!selected.reviews.length}><summary>{selected.reviews.length?'تصحيح المراجعة مع حفظ السابقة':'إضافة المراجعة'}</summary><ActionForm key={`${selected.id}:${lastReview?.version??0}`} action={reviewAssignment} label="حفظ المراجعة"><input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="assignment_id" value={assignment}/><input type="hidden" name="submission_id" value={selected.id}/><input type="hidden" name="version" value={lastReview?.version??0}/>
          <label>قرار المراجعة<select name="decision" required defaultValue="graded"><option value="graded">تقييم بدرجة</option>{a.is_open&&Date.parse(a.due_at)>Date.now()&&selected.attempt_number<a.max_submissions&&<option value="revise">طلب تعديل وإعادة تقديم</option>}</select></label><label>الدرجة عند اختيار التقييم<input type="number" name="score" min={0} max={a.max_score} step={1} defaultValue={lastReview?.score??''}/></label><p className="hint">الدرجة لا تُستخدم عند طلب إعادة التقديم.</p><label>تعليق يظهر للمتدرب<textarea name="comment" required minLength={3} maxLength={6000} rows={4}/></label><label>سبب الإجراء أو التصحيح للسجل الداخلي<input name="reason" required minLength={3} maxLength={500}/></label>
        </ActionForm></details>:<p>توجد نسخة تسليم أحدث؛ هذه النسخة محفوظة للقراءة فقط.</p>}
      </section>}
    </>}
  </div>;
}
