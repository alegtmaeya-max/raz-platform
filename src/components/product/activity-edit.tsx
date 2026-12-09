'use client';
import { useId, useState } from 'react';
import { ActionForm } from './action-form';
import { DateTimeInput } from '@/components/training/date-time-field';
import { deleteActivity, editActivity } from '@/lib/product/activity-edit-actions';
import { toMakkahInput } from '@/lib/training/validation';
import { localToInstant } from '@/lib/training/schedule-rules';

export type EditableItem = {
  id: string; version: number; title: string; instructions?: string; question?: string; available_from: string; due_at?: string; available_until?: string;
  max_submissions?: number; max_score?: number; pass_score?: number; duration_minutes?: number; max_attempts?: number; pass_bps?: number;
  questions?: { text: string; choices: string[]; correct?: number }[];
};
const LOCK = 'مقفل بعد بدء المتدربين حفاظًا على عدالة التقييم.';
const Locked = ({ children }: { children: string }) => <p className="product-locked">{children}</p>;

function Window({ startName, endName, startLabel, endLabel, start, end, locked }: { startName: string; endName: string; startLabel: string; endLabel: string; start: string; end: string; locked: boolean }) {
  const id = useId();
  const [from, setFrom] = useState(toMakkahInput(start)), [until, setUntil] = useState(toMakkahInput(end));
  const [fromOriginal, untilOriginal] = [toMakkahInput(start), toMakkahInput(end)];
  const shortened = locked && ((localToInstant(until) ?? 0) < (localToInstant(untilOriginal) ?? 0) || (localToInstant(from) ?? 0) > (localToInstant(fromOriginal) ?? 0));
  return <>
    <DateTimeInput id={`${id}-s`} name={startName} label={startLabel} value={from} required onChange={setFrom} max={locked ? fromOriginal : undefined} />
    <DateTimeInput id={`${id}-e`} name={endName} label={endLabel} value={until} required onChange={setUntil} min={locked ? untilOriginal : undefined} />
    {locked && <p className={shortened ? 'product-error' : 'product-locked'} role={shortened ? 'alert' : undefined}>{shortened ? 'لا يمكن تقصير المواعيد بعد بدء المتدربين: اجعل البداية أبكر أو النهاية أبعد.' : 'بعد بدء المتدربين يمكن تمديد المواعيد فقط (بداية أبكر أو نهاية أبعد).'}</p>}
  </>;
}
function QuestionsEditor({ initial }: { initial: NonNullable<EditableItem['questions']> }) {
  const [items, setItems] = useState(initial.map((q, key) => ({ key, text: q.text, choices: [...q.choices], correct: q.correct ?? 0 })));
  const [next, setNext] = useState(initial.length);
  const patch = (key: number, change: Partial<(typeof items)[number]>) => setItems(items.map(item => item.key === key ? { ...item, ...change } : item));
  return <>
    <input type="hidden" name="question_count" value={items.length} />
    {items.map((q, index) => <section className="product-card" key={q.key} aria-label={`السؤال ${index + 1}`}>
      <label>السؤال {index + 1}<textarea name={`question_${index}`} required minLength={2} maxLength={2000} value={q.text} onChange={event => patch(q.key, { text: event.target.value })} /></label>
      {q.choices.map((choice, n) => <label key={n}>الخيار {n + 1}<input name={`choice_${index}`} required maxLength={500} value={choice} onChange={event => patch(q.key, { choices: q.choices.map((c, i) => i === n ? event.target.value : c) })} /></label>)}
      <label>الإجابة الصحيحة<select name={`correct_${index}`} required value={q.correct} onChange={event => patch(q.key, { correct: Number(event.target.value) })}>{q.choices.map((_, n) => <option key={n} value={n}>الخيار {n + 1}</option>)}</select></label>
      <div className="product-actions">
        {q.choices.length < 6 && <button type="button" className="button secondary" onClick={() => patch(q.key, { choices: [...q.choices, ''] })}>إضافة خيار</button>}
        {q.choices.length > 2 && <button type="button" className="button secondary" onClick={() => patch(q.key, { choices: q.choices.slice(0, -1), correct: Math.min(q.correct, q.choices.length - 2) })}>حذف آخر خيار</button>}
        {items.length > 1 && <button type="button" className="button secondary" onClick={() => setItems(items.filter(item => item.key !== q.key))}>حذف السؤال {index + 1}</button>}
      </div>
    </section>)}
    {items.length < 30 && <button type="button" className="button secondary" onClick={() => { setItems([...items, { key: next, text: '', choices: ['', ''], correct: 0 }]); setNext(next + 1); }}>إضافة سؤال</button>}
  </>;
}

/** «تعديل»: every field before learner work; after it only what the database allows (the rest is shown disabled, with the reason beside it). */
export function ActivityEdit({ kind, offering, item, learnerWork }: { kind: 'assignment' | 'feedback' | 'assessment'; offering: string; item: EditableItem; learnerWork: boolean }) {
  const noun = kind === 'assignment' ? 'الواجب' : kind === 'feedback' ? 'تقييم التجربة' : 'الاختبار';
  return <details className="product-edit"><summary>تعديل {noun}</summary>
    <p className="hint">{learnerWork ? 'بدأ متدربون العمل على هذا العنصر: يمكنك تعديل العنوان والتعليمات وتمديد المواعيد وزيادة عدد المحاولات فقط.' : 'لم يبدأ أي متدرب بعد، فكل الحقول قابلة للتعديل.'} كل تعديل يُحفظ كنسخة جديدة مع سببه.</p>
    <ActionForm action={editActivity} label="حفظ التعديل">
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="activity_id" value={item.id} /><input type="hidden" name="offering_id" value={offering} /><input type="hidden" name="version" value={item.version} />
      <label>العنوان<input name="title" required minLength={2} maxLength={180} defaultValue={item.title} /></label>
      {kind === 'feedback'
        ? <><label>سؤال التقييم<textarea name="question" required minLength={5} maxLength={500} rows={3} defaultValue={item.question} disabled={learnerWork} /></label>{learnerWork && <Locked>{`لا يتغير السؤال بعد وصول أول استجابة: ${LOCK}`}</Locked>}</>
        : <label>التعليمات{kind === 'assignment' ? ' ومعايير التصحيح' : ''}<textarea name="instructions" required={kind === 'assignment'} minLength={kind === 'assignment' ? 10 : undefined} maxLength={kind === 'assignment' ? 12000 : 4000} rows={6} defaultValue={item.instructions} /></label>}
      <Window startName="available_from" endName={kind === 'assignment' ? 'due_at' : 'available_until'} startLabel="بداية الإتاحة" endLabel={kind === 'assignment' ? 'آخر موعد للتسليم' : 'نهاية الإتاحة'} start={item.available_from} end={(kind === 'assignment' ? item.due_at : item.available_until) ?? ''} locked={learnerWork} />
      {kind === 'assignment' && <>
        <label>الدرجة الكاملة<input name="max_score" type="number" min={1} max={1000} step={1} required defaultValue={item.max_score} disabled={learnerWork} /></label>{learnerWork && <Locked>{`الدرجة الكاملة ${LOCK}`}</Locked>}
        <label>درجة الاجتياز<input name="pass_score" type="number" min={0} max={1000} step={1} required defaultValue={item.pass_score} disabled={learnerWork} /></label>{learnerWork && <Locked>{`درجة الاجتياز ${LOCK}`}</Locked>}
        <label>عدد نسخ التسليم المسموح<select name="max_submissions" required defaultValue={item.max_submissions}>{[1, 2, 3, 4, 5].filter(n => !learnerWork || n >= (item.max_submissions ?? 1)).map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        {learnerWork && <Locked>يمكن زيادة العدد فقط، لا إنقاصه.</Locked>}</>}
      {kind === 'assessment' && <>
        <label>المدة بالدقائق<input name="duration_minutes" type="number" min={1} max={180} required defaultValue={item.duration_minutes} disabled={learnerWork} /></label>{learnerWork && <Locked>{`مدة الاختبار ${LOCK}`}</Locked>}
        <label>حد الاجتياز بالنسبة المئوية<input name="pass_percent" type="number" min={0} max={100} step={1} required defaultValue={(item.pass_bps ?? 0) / 100} disabled={learnerWork} /></label>{learnerWork && <Locked>{`حد الاجتياز ${LOCK}`}</Locked>}
        <label>عدد المحاولات المسموح<input name="max_attempts" type="number" min={learnerWork ? item.max_attempts : 1} max={5} required defaultValue={item.max_attempts} /></label>{learnerWork && <Locked>يمكن زيادة المحاولات فقط، لا إنقاصها.</Locked>}
        {learnerWork ? <><h4>الأسئلة والإجابات الصحيحة</h4><Locked>{`الأسئلة والإجابات الصحيحة ${LOCK} لتغييرها انشر اختبارًا جديدًا.`}</Locked><ol>{item.questions?.map((q, i) => <li key={i}>{q.text}</li>)}</ol></> : <QuestionsEditor initial={item.questions ?? []} />}</>}
      <label>سبب التعديل<input name="reason" required minLength={3} maxLength={500} placeholder="مثل: توضيح المطلوب في الفقرة الثانية" /></label>
    </ActionForm>
  </details>;
}
/** «حذف»: only while no learner has worked on the item; otherwise the way out is closing it. */
export function ActivityDelete({ kind, offering, id, version, learnerWork }: { kind: 'assignment' | 'feedback' | 'assessment'; offering: string; id: string; version: number; learnerWork: boolean }) {
  return <details className="product-edit"><summary>حذف</summary>
    {learnerWork ? <p className="hint">لا يمكن الحذف لأن متدربين بدأوا العمل على هذا العنصر. استخدم الإغلاق ليتوقف استقبال المشاركات ويبقى السجل.</p>
      : <ActionForm action={deleteActivity} label="تأكيد الحذف النهائي">
        <input type="hidden" name="kind" value={kind} /><input type="hidden" name="activity_id" value={id} /><input type="hidden" name="offering_id" value={offering} /><input type="hidden" name="version" value={version} />
        <label>سبب الحذف<input name="reason" required minLength={3} maxLength={500} /></label>
        <label className="product-check"><input type="checkbox" name="confirmed" required />أفهم أن الحذف نهائي ولا يمكن التراجع عنه؛ تبقى آخر نسخة وسبب الحذف في سجل التدقيق فقط.</label>
      </ActionForm>}
  </details>;
}
