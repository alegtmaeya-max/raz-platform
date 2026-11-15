import { ActionForm } from './action-form';
import { AttendanceEditor } from './attendance-editor';
import { saveMaterial } from '@/lib/product/actions';
import { toMakkahInput } from '@/lib/training/validation';
import type { LearningWorkspace,LearningMaterial } from '@/lib/product/types';

function MaterialForm({offering,material}:{offering:string;material?:LearningMaterial}) {
  return <ActionForm action={saveMaterial} label={material?'حفظ نسخة المادة':'إضافة المادة'}>
    <input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="material_id" value={material?.id??''}/><input type="hidden" name="version" value={material?.version??0}/>
    <label>عنوان المادة<input name="title" required minLength={2} maxLength={180} defaultValue={material?.title??''}/></label>
    <label>محتوى المادة أو إرشاداتها<textarea name="body" maxLength={20000} rows={5} defaultValue={material?.body??''}/></label>
    <label>رابط مصدر خارجي اختياري (HTTPS)<input name="url" type="url" maxLength={2000} defaultValue={material?.url??''}/></label>
    <p className="hint">استخدم رابطًا مصرحًا بمشاركته مع المتدربين. صلاحية الوصول في المصدر الخارجي تُدار لدى مزوده.</p>
    <label>بداية الإتاحة بتوقيت مكة<input type="datetime-local" name="available_from" required defaultValue={toMakkahInput(material?.available_from??new Date().toISOString())}/></label>
    <label>نهاية الإتاحة (اختياري)<input type="datetime-local" name="available_until" defaultValue={toMakkahInput(material?.available_until)}/></label>
    <label className="product-check"><input type="checkbox" name="published" defaultChecked={material?.published??false}/>نشر المادة للمتدربين المسجلين خلال فترة الإتاحة</label>
  </ActionForm>;
}
export function LearningPanel({offering,workspace}:{offering:string;workspace:LearningWorkspace}) {
  return <div className="product-shell">{workspace.can_edit&&<section className="panel"><h2>تقرير الدفعة</h2><p>يشمل التسجيلات النشطة والمكتملة، وكل الجلسات القائمة بما فيها المستقبلية. الحضور غير المسجل لا يُفترض مكتملًا، والتعديلات التي تحتاج مراجعة لا تدخل في المجموع. النتائج وصفية ولا تثبت أهلية الشهادة.</p><a className="button secondary" href={`/admin/operations/${offering}/report`}>تنزيل تقرير التعلم CSV</a></section>}<section className="panel"><h2>المواد التعليمية</h2>
    {workspace.materials.length?workspace.materials.map(material=><article className="product-card" key={material.id}>
      <h3>{material.title}</h3><p className="product-text">{material.body}</p>
      {material.url&&<a className="button secondary" href={material.url} target="_blank" rel="noopener noreferrer">فتح المصدر الخارجي</a>}
      {workspace.can_edit&&<details><summary>تعديل المادة — {material.published?'منشورة':'مسودة'} — الإصدار {material.version}</summary><MaterialForm key={material.version} offering={offering} material={material}/></details>}
    </article>):<p>لا توجد مواد متاحة حاليًا.</p>}
    {workspace.can_edit&&<details><summary>إضافة مادة تعليمية</summary><MaterialForm offering={offering}/></details>}
  </section><section className="panel"><h2>سجل الحضور</h2><p className="hint">استيفاء حضور الجلسة لا يعني إصدار شهادة؛ متطلبات الإتمام الأخرى تُراجع بشكل مستقل.</p>
    {workspace.attendance.length?<div className="product-table-wrap"><table className="product-table"><thead><tr>{workspace.can_edit&&<th scope="col">المتدرب</th>}<th scope="col">الجلسة</th><th scope="col">الحضور / المدة بالثواني</th><th scope="col">الحالة</th></tr></thead><tbody>{workspace.attendance.map(row=><tr key={`${row.enrollment_id}:${row.session_id}`}>
      {workspace.can_edit&&<td>{workspace.learners.find(e=>e.id===row.enrollment_id)?.full_name??'تسجيل سابق'}</td>}<td>{workspace.sessions.find(s=>s.id===row.session_id)?.title??'جلسة سابقة'}</td><td>{row.attended_seconds} / {row.scheduled_seconds}</td><td>{row.needs_review?'تغيرت الجلسة — يلزم إعادة المراجعة':row.meets_threshold?'استوفى حد الحضور':'لم يستوفِ حد الحضور'}</td></tr>)}</tbody></table></div>:<p>لم يُسجل حضور بعد.</p>}
    {workspace.can_edit&&<details><summary>تسجيل الحضور أو تصحيحه</summary><AttendanceEditor offering={offering} workspace={workspace}/></details>}
  </section></div>;
}
