import { ActionForm } from './action-form';
import { AttendanceSheet } from './attendance-sheet';
import { saveMaterial } from '@/lib/product/actions';
import { deleteMaterial,editMaterial } from '@/lib/product/activity-edit-actions';
import { toMakkahInput } from '@/lib/training/validation';
import { WindowFields } from '@/components/training/date-time-field';
import { windowDefaults } from '@/lib/training/schedule-rules';
import type { LearningWorkspace,LearningMaterial } from '@/lib/product/types';
import { serverSupabase } from '@/lib/supabase/server';
import { listFiles } from '@/lib/product/files';
import { FileAttachments } from './file-attachments';
import { MeetingLinksPanel } from './meeting-links';
import { RestoreButton } from '@/components/ui/removal-dialog';
import { formatMakkahDate } from '@/lib/catalog-data';

type DeletedMaterial={id:string;title:string;version:number;deleted_at:string};

function MaterialForm({offering,material}:{offering:string;material?:LearningMaterial}) {
  return <ActionForm action={material?editMaterial:saveMaterial} label={material?'حفظ نسخة المادة':'إضافة المادة'}>
    <input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="material_id" value={material?.id??''}/><input type="hidden" name="version" value={material?.version??0}/>
    <label>عنوان المادة<input name="title" required minLength={2} maxLength={180} defaultValue={material?.title??''}/></label>
    <label>محتوى المادة أو إرشاداتها<textarea name="body" maxLength={20000} rows={5} defaultValue={material?.body??''}/></label>
    <label>رابط مصدر خارجي اختياري (HTTPS)<input name="url" type="url" maxLength={2000} defaultValue={material?.url??''}/></label>
    <p className="hint">استخدم رابطًا مصرحًا بمشاركته مع المتدربين. صلاحية الوصول في المصدر الخارجي تُدار لدى مزوده.</p>
    <WindowFields startName="available_from" endName="available_until" startLabel="بداية الإتاحة" endLabel="نهاية الإتاحة" endRequired={false} startDefault={material?toMakkahInput(material.available_from):windowDefaults(0).start} endDefault={material?toMakkahInput(material.available_until):''} endHint="اتركها فارغة لتبقى المادة متاحة دون موعد نهاية."/>
    <label className="product-check"><input type="checkbox" name="published" defaultChecked={material?.published??false}/>نشر المادة للمتدربين المسجلين خلال فترة الإتاحة</label>
  </ActionForm>;
}
const minutes=(seconds:number)=>Math.round(seconds/60).toLocaleString('ar-SA-u-nu-latn');
export async function MaterialsPanel({offering,workspace}:{offering:string;workspace:LearningWorkspace}) {
  const db=await serverSupabase();
  // Editors also see what was deleted, so a material removed by mistake can come back (as an unpublished draft).
  const deleted:DeletedMaterial[]=db&&workspace.can_edit?(await db.rpc('learning_materials_deleted',{target_offering:offering})).data??[]:[];
  const files=db?await Promise.all(workspace.materials.map(m=>listFiles(db,'material',m.id))):workspace.materials.map(()=>[]);
  return <section className="panel"><h2>المواد التعليمية</h2>
    {workspace.materials.length?workspace.materials.map((material,i)=><article className="product-card" key={material.id}>
      <h3>{material.title}</h3><p className="product-text">{material.body}</p>
      {material.url&&<a className="button secondary" href={material.url} target="_blank" rel="noopener noreferrer">فتح المصدر الخارجي</a>}
      <FileAttachments purpose="material" parent={material.id} files={files[i]} canUpload={workspace.can_edit} canRemove={workspace.can_edit} limit={10}/>
      {workspace.can_edit&&<details className="product-edit"><summary>تعديل المادة — {material.published?'منشورة':'غير منشورة'}</summary><MaterialForm key={material.version} offering={offering} material={material}/></details>}
      {workspace.can_edit&&<details className="product-edit"><summary>حذف المادة</summary><p className="hint">تُخفى المادة عن الجميع، وتبقى نسخها وملفاتها محفوظة في السجل.</p>
        <ActionForm action={deleteMaterial} label="تأكيد الحذف"><input type="hidden" name="offering_id" value={offering}/><input type="hidden" name="material_id" value={material.id}/><input type="hidden" name="version" value={material.version}/>
          <label className="product-check"><input type="checkbox" name="confirmed" required/>أفهم أن المادة ستختفي من مساحة التعلم.</label></ActionForm></details>}
    </article>):<p>لا توجد مواد متاحة حاليًا.</p>}
    {workspace.can_edit&&deleted.length>0&&<details className="product-edit"><summary>المواد المحذوفة ({deleted.length.toLocaleString('ar-SA-u-nu-latn')})</summary><p className="hint">تعود المادة المستعادة مسودة غير منشورة؛ راجعها ثم انشرها عندما تكون جاهزة.</p>
      <ul className="ui-list">{deleted.map(m=><li key={m.id} className="ui-card-actions"><span>{m.title}<span className="hint"> — حُذفت في {formatMakkahDate(m.deleted_at)}</span></span><RestoreButton entity="material" id={m.id} version={m.version} offeringId={offering} size="sm"/></li>)}</ul></details>}
    {workspace.can_edit&&<details className="product-add"><summary>＋ إضافة مادة تعليمية</summary><MaterialForm offering={offering}/><p className="hint">احفظ المادة أولًا ثم أرفق ملفاتها من بطاقتها.</p></details>}
  </section>;
}
export function AttendancePanel({offering,workspace}:{offering:string;workspace:LearningWorkspace}) {
  if(workspace.can_edit) return <div className="product-shell"><section className="panel"><div className="product-panel-heading"><div><h2>كشف الحضور</h2><p className="hint">اختر الجلسة ثم حدّد حالة كل متدرب. حضور الجلسة وحده لا يعني إصدار الشهادة.</p></div><a className="button secondary" href={`/admin/operations/${offering}/report`}>تنزيل تقرير الحضور والتعلم (CSV)</a></div>
    <AttendanceSheet offering={offering} workspace={workspace}/></section></div>;
  return <section className="panel"><h2>سجل الحضور</h2><p className="hint">استيفاء حضور الجلسة لا يعني إصدار شهادة؛ متطلبات الإتمام الأخرى تُراجع بشكل مستقل.</p>
    {workspace.attendance.length?<div className="product-table-wrap" tabIndex={0} role="region" aria-label="جدول، مرّر أفقيًا لرؤية بقية الأعمدة"><table className="product-table"><thead><tr><th scope="col">الجلسة</th><th scope="col">الحضور (دقيقة)</th><th scope="col">الحالة</th></tr></thead><tbody>{workspace.attendance.map(row=><tr key={`${row.enrollment_id}:${row.session_id}`}>
      <td>{workspace.sessions.find(s=>s.id===row.session_id)?.title??'جلسة سابقة'}</td><td>{minutes(row.attended_seconds)} من {minutes(row.scheduled_seconds)}</td><td>{row.needs_review?'تغيرت الجلسة — يلزم إعادة المراجعة':row.meets_threshold?'استوفى حد الحضور':'لم يستوفِ حد الحضور'}</td></tr>)}</tbody></table></div>:<p>لم يُسجل حضور بعد.</p>}
  </section>;
}
export function LearningPanel({offering,workspace}:{offering:string;workspace:LearningWorkspace}) {
  return <div className="product-shell"><MeetingLinksPanel offering={offering} workspace={workspace}/><MaterialsPanel offering={offering} workspace={workspace}/><AttendancePanel offering={offering} workspace={workspace}/></div>;
}
