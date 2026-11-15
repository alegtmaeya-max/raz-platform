'use client';
import { useState } from 'react';
import { ActionForm } from './action-form';
import { saveAttendance } from '@/lib/product/actions';
import type { LearningWorkspace } from '@/lib/product/types';

const localTime=(seconds:number)=>new Date(seconds*1000+10800000).toISOString().slice(0,19);
export function AttendanceEditor({offering,workspace}:{offering:string;workspace:LearningWorkspace}) {
  const [enrollment,setEnrollment]=useState(workspace.learners[0]?.id??'');
  const [session,setSession]=useState(workspace.sessions[0]?.id??'');
  const record=workspace.attendance.find(row=>row.enrollment_id===enrollment&&row.session_id===session);
  if(!workspace.learners.length||!workspace.sessions.length)return <p>يظهر تسجيل الحضور بعد وجود متدربين مسجلين وجلسات.</p>;
  return <><label>المتدرب<select value={enrollment} onChange={event=>setEnrollment(event.target.value)}>{workspace.learners.map(row=><option key={row.id} value={row.id}>{row.full_name||'متدرب بلا اسم'}</option>)}</select></label>
    <label>الجلسة<select value={session} onChange={event=>setSession(event.target.value)}>{workspace.sessions.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
    <AttendancePeriods key={`${enrollment}:${session}:${record?.version??0}`} offering={offering} enrollment={enrollment} session={session} record={record}/></>;
}
function AttendancePeriods({offering,enrollment,session,record}:{offering:string;enrollment:string;session:string;record?:LearningWorkspace['attendance'][number]}) {
  const [rows,setRows]=useState((record?.intervals??[]).map((row,i)=>({id:i,start:localTime(row.start),end:localTime(row.end)})));
  const [nextId,setNextId]=useState(rows.length);
  return <ActionForm action={saveAttendance} label="حفظ فترات الحضور">
    <input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="enrollment_id" value={enrollment}/><input type="hidden" name="session_id" value={session}/><input type="hidden" name="version" value={record?.version??0}/>
    <p>الأوقات بتوقيت مكة. الحفظ يستبدل فترات هذا المتدرب في هذه الجلسة ويحفظ تاريخ التصحيح. التداخل لا يُحسب مرتين.</p>
    {rows.map((row,i)=><div className="product-card" key={row.id}><label>الدخول — الفترة {i+1}<input type="datetime-local" step="1" name="interval_start" defaultValue={row.start} required/></label><label>الخروج — الفترة {i+1}<input type="datetime-local" step="1" name="interval_end" defaultValue={row.end} required/></label><button type="button" className="button secondary" onClick={()=>setRows(rows.filter(r=>r.id!==row.id))}>إزالة الفترة {i+1}</button></div>)}
    <button type="button" className="button secondary" disabled={rows.length>=1000} onClick={()=>{setRows([...rows,{id:nextId,start:'',end:''}]);setNextId(nextId+1);}}>إضافة فترة حضور</button>
    {!rows.length&&<label className="product-check"><input type="checkbox" name="absent" required/>تأكيد تسجيل الغياب الكامل</label>}
    <label>مصدر الإدخال أو سبب التصحيح<input name="reason" required minLength={3} maxLength={500}/></label>
  </ActionForm>;
}
