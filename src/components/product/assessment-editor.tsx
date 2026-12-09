'use client';
import { useState } from 'react';
import { ActionForm } from './action-form';
import { publishAssessment } from '@/lib/product/assessment-actions';
import { WindowFields } from '@/components/training/date-time-field';
import { windowDefaults } from '@/lib/training/schedule-rules';

export function AssessmentEditor({offering,now}:{offering:string;now:string}) {
  const [ids,setIds]=useState([0]);const [next,setNext]=useState(1);const defaults=windowDefaults(7,Date.parse(now));
  return <ActionForm action={publishAssessment} label="نشر الاختبار التعليمي">
    <input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="question_count" value={ids.length}/>
    <label>عنوان الاختبار<input name="title" required minLength={2} maxLength={180}/></label>
    <label>تعليمات المتدرب<textarea name="instructions" maxLength={4000} rows={3}/></label>
    <label>المدة بالدقائق<input name="duration_minutes" type="number" min={1} max={180} defaultValue={20} required/></label>
    <label>عدد المحاولات المسموح<input name="max_attempts" type="number" min={1} max={5} defaultValue={2} required/></label>
    <label>حد الاجتياز بالنسبة المئوية<input name="pass_percent" type="number" min={0} max={100} step={1} defaultValue={80} required/></label>
    <WindowFields startName="available_from" endName="available_until" startLabel="بداية الإتاحة" endLabel="نهاية الإتاحة" startDefault={defaults.start} endDefault={defaults.end} endHint="الافتراضي بعد أسبوع من البداية؛ عدّله حسب الحاجة."/>
    {ids.map((id,index)=><section className="product-card" key={id} aria-label={`السؤال ${index+1}`}>
      <label>السؤال {index+1}<textarea name={`question_${index}`} required minLength={2} maxLength={2000}/></label>
      {[0,1,2,3].map(choice=><label key={choice}>الخيار {choice+1}<input name={`choice_${index}`} required maxLength={500}/></label>)}
      <label>الإجابة الصحيحة<select name={`correct_${index}`} required defaultValue=""><option value="" disabled>اختر الإجابة</option>{[0,1,2,3].map(n=><option key={n} value={n}>الخيار {n+1}</option>)}</select></label>
      {ids.length>1&&<button type="button" className="button secondary" onClick={()=>setIds(ids.filter(v=>v!==id))}>حذف السؤال {index+1}</button>}
    </section>)}
    {ids.length<30&&<button type="button" className="button secondary" onClick={()=>{setIds([...ids,next]);setNext(next+1);}}>إضافة سؤال</button>}
    <label className="product-check"><input name="confirmed" type="checkbox" required/>راجعت الأسئلة والإجابات والمواعيد. أعلم أن النشر يثبت هذه النسخة؛ التصحيح لاحقًا يحتاج اختبارًا جديدًا.</label>
  </ActionForm>;
}
