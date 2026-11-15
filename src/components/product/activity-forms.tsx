import {randomUUID} from 'node:crypto';
import {ActionForm} from './action-form';
import {publishAssignment,publishFeedback,closeActivity} from '@/lib/product/activity-actions';
import {toMakkahInput} from '@/lib/training/validation';
export function AssignmentCreate({offering}:{offering:string}){
  return <ActionForm action={publishAssignment} label="نشر الواجب">
    <input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="request_id" value={randomUUID()}/>
    <label>عنوان الواجب<input name="title" required minLength={2} maxLength={180}/></label>
    <label>التعليمات ومعايير التصحيح<textarea name="instructions" required minLength={10} maxLength={12000} rows={6}/></label>
    <p className="hint">يستقبل هذا الواجب إجابة نصية حتى ٢٠ ألف حرف. اذكر المطلوب ومعايير الدرجة بوضوح للمتدرب.</p>
    <label>بداية الإتاحة بتوقيت مكة<input name="available_from" type="datetime-local" defaultValue={toMakkahInput(new Date().toISOString())} required/></label>
    <label>آخر موعد للتسليم بتوقيت مكة<input name="due_at" type="datetime-local" required/></label>
    <label>الدرجة الكاملة<input name="max_score" type="number" min={1} max={1000} step={1} required/></label>
    <label>درجة الاجتياز<input name="pass_score" type="number" min={0} max={1000} step={1} required/></label>
    <label>عدد نسخ التسليم المسموح<select name="max_submissions" required defaultValue=""><option value="" disabled>اختر العدد</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
    <p className="hint">تتاح إعادة التقديم بعد طلب تعديل من المراجع، وفي حدود الموعد والعدد المحددين.</p>
    <label className="product-check"><input name="confirmed" type="checkbox" required/>راجعت التعليمات والمواعيد والدرجات. تُحفظ هذه النسخة ثابتة بعد النشر.</label>
  </ActionForm>;
}
export function FeedbackCreate({offering}:{offering:string}){
  return <ActionForm action={publishFeedback} label="نشر تقييم التجربة">
    <input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="request_id" value={randomUUID()}/>
    <label>عنوان التقييم<input name="title" required minLength={2} maxLength={180}/></label>
    <label>سؤال التقييم<textarea name="question" required minLength={5} maxLength={500} rows={3}/></label>
    <p>صغ سؤالًا يناسب مقياسًا من ١ (منخفض جدًا) إلى ٥ (مرتفع جدًا). المشاركة اختيارية ولا تدخل في متطلبات الاجتياز.</p>
    <label>بداية الإتاحة بتوقيت مكة<input name="available_from" type="datetime-local" defaultValue={toMakkahInput(new Date().toISOString())} required/></label>
    <label>نهاية الإتاحة بتوقيت مكة<input name="available_until" type="datetime-local" required/></label>
    <label className="product-check"><input name="confirmed" type="checkbox" required/>راجعت السؤال والمواعيد وأوافق على نشر هذه النسخة الثابتة.</label>
  </ActionForm>;
}
export function ActivityClose({offering,id,kind}:{offering:string;id:string;kind:'assignment'|'feedback'}){
  return <details><summary>إغلاق استقبال {kind==='assignment'?'التسليمات':'التقييمات'}</summary><ActionForm action={closeActivity} label="تأكيد الإغلاق">
    <input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="activity_id" value={id}/><input type="hidden" name="kind" value={kind}/>
    <label>سبب الإغلاق<input name="reason" required minLength={3} maxLength={500}/></label>
    <label className="product-check"><input type="checkbox" name="confirmed" required/>أفهم أن الإغلاق يمنع المشاركات الجديدة فورًا، بما فيها تسليم مسودة واجب موجودة، ويحفظ السجل السابق.</label>
  </ActionForm></details>;
}
