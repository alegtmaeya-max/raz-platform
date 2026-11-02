export type LearningReportRow={enrollment_id:string;full_name:string;status:string;attendance_threshold_bps:number;session_count:number;recorded_sessions:number;stale_sessions:number;scheduled_seconds:number;attended_seconds:number;submitted_attempts:number;passed_attempts:number};
export type LearningReport={offering_id:string;generated_at:string;rows:LearningReportRow[]};
// Quote all fields, neutralize formula prefixes even after whitespace/control characters.
export function csvCell(value:string|number):string {
  const source=String(value).replace(/\u0000/g,'');
  const safe=/^[\s\u0001-\u001f]*[=+@-]/.test(source)?`'${source}`:source;
  return `"${safe.replace(/"/g,'""')}"`;
}
export function learningCsv(report:LearningReport):string {
  const header=['معرف التسجيل','اسم المتدرب','حالة التسجيل','حد الحضور من 10000','عدد الجلسات القائمة','الجلسات ذات سجل حضور','السجلات التي تحتاج مراجعة','الوقت المجدول بالثواني','الحضور المحتسب بالثواني','المحاولات المسلمة','المحاولات المجتازة','وقت استخراج التقرير UTC'];
  return '\ufeff'+[header,...report.rows.map(r=>[r.enrollment_id,r.full_name,r.status,r.attendance_threshold_bps,r.session_count,r.recorded_sessions,r.stale_sessions,r.scheduled_seconds,r.attended_seconds,r.submitted_attempts,r.passed_attempts,report.generated_at])].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
