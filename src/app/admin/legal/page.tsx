import { redirect } from 'next/navigation';
import Link from 'next/link';
import { hasPermission } from '@/lib/access/types';
import { requireStaff } from '@/lib/access/server';
import { LEGAL_DOC_LABELS, LEGAL_DOC_TYPES, parseLegalAdmin, type LegalAdminDocument } from '@/lib/legal/documents-data';
import { placeholderCount } from '@/lib/legal/format';
import { publishLegalDocument, saveLegalDraft } from '@/lib/legal/actions';
import { ActionForm } from '@/components/product/action-form';
import { LegalText } from '@/components/legal/legal-text';
import '@/components/product/product.css';

export const metadata = { title: 'النصوص القانونية' };
export const dynamic = 'force-dynamic';
const dateFormat = new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });
const number = (n: number) => new Intl.NumberFormat('ar-SA').format(n);

export default async function LegalAdmin() {
  const { db, context } = await requireStaff();
  if (!hasPermission(context, 'legal.manage')) redirect('/access-denied?portal=staff');
  const { data, error } = await db.rpc('legal_admin_overview');
  const overview = data && typeof data === 'object' ? data as Record<string, unknown> : null;
  const documents = LEGAL_DOC_TYPES.map(kind => overview ? parseLegalAdmin(overview[kind]) : null);
  if (error || documents.some(doc => !doc)) throw new Error('Legal documents unavailable');
  return <div className="product-shell"><div className="page-heading"><span className="eyebrow">الإعدادات</span><h1>النصوص القانونية</h1>
    <p>عدّل سياسة الخصوصية والشروط والأحكام، واحفظها مسودة، ثم انشرها. لا يظهر للزوار إلا النص المنشور، وكل نشر يصبح إصدارًا جديدًا برقم وتاريخ ولا يمكن تغييره بعد ذلك.</p></div>
    {documents.map(doc => <LegalEditor key={doc!.doc_type} doc={doc!} />)}
  </div>;
}

function LegalEditor({ doc }: { doc: LegalAdminDocument }) {
  const label = LEGAL_DOC_LABELS[doc.doc_type];
  const draft = doc.draft;
  const open = draft ? placeholderCount(draft.title) + placeholderCount(draft.body) : 0;
  const latest = doc.latest;
  const changed = Boolean(draft && (!latest || latest.title !== draft.title || latest.body !== draft.body));
  return <section className="panel" aria-labelledby={`legal-${doc.doc_type}`}>
    <h2 id={`legal-${doc.doc_type}`}>{label}</h2>
    <p className="hint">{latest ? <>المنشور حاليًا: الإصدار {number(latest.version)} بتاريخ {dateFormat.format(new Date(latest.published_at))}. <Link href={`/${doc.doc_type}`} target="_blank">فتح الصفحة العامة</Link></>
      : 'لم يُنشر نص بعد. الصفحة العامة غير ظاهرة، وروابطها مخفية في أسفل الموقع.'}</p>
    <ActionForm action={saveLegalDraft} label="حفظ المسودة">
      <input type="hidden" name="kind" value={doc.doc_type} /><input type="hidden" name="revision" value={draft?.revision ?? 0} />
      <label>العنوان<input name="title" required minLength={3} maxLength={180} defaultValue={draft?.title ?? latest?.title ?? label} /></label>
      <label>النص<textarea name="body" required minLength={20} maxLength={60000} rows={18} defaultValue={draft?.body ?? latest?.body ?? ''} aria-describedby={`legal-format-${doc.doc_type}`} /></label>
      <p id={`legal-format-${doc.doc_type}`} className="hint">التنسيق: «###» قبل العنوان الفرعي، و«-» لبداية نقطة، و«1.» لقائمة مرقمة، و«**نص**» للخط العريض، وسطر فارغ بين الفقرات. لا يُقبل HTML.</p>
      <label>سبب التعديل (يُحفظ في سجل الإجراءات)<input name="reason" required minLength={3} maxLength={500} /></label>
    </ActionForm>
    {draft && <>
      {open > 0 ? <p className="notice" role="status">في المسودة {number(open)} من الأقواس المربعة [ ] التي لم تُملأ. لن يُسمح بالنشر قبل استبدالها بالنص النهائي.</p>
        : changed ? <p className="hint" role="status">المسودة جاهزة للنشر (آخر حفظ {dateFormat.format(new Date(draft.updated_at))}).</p>
        : <p className="hint" role="status">المسودة مطابقة للنص المنشور، فلا حاجة للنشر.</p>}
      <details><summary>معاينة المسودة</summary><article className="legal-text"><h2>{draft.title}</h2><LegalText body={draft.body} /></article></details>
      {open === 0 && changed && <ActionForm action={publishLegalDocument} label={latest ? `نشر الإصدار ${number(latest.version + 1)}` : 'نشر الإصدار الأول'}>
        <input type="hidden" name="kind" value={doc.doc_type} /><input type="hidden" name="revision" value={draft.revision} />
        <label>سبب الاعتماد (يُحفظ في سجل الإجراءات)<input name="reason" required minLength={3} maxLength={500} /></label>
        <label className="product-check"><input type="checkbox" name="confirm" required />أؤكد أن المسودة المحفوظة أعلاه هي النص المعتمد، وأن نشرها يجعلها ظاهرة للزوار.</label>
      </ActionForm>}
    </>}
    {doc.history.length > 0 && <details><summary>الإصدارات المنشورة ({number(doc.history.length)})</summary>
      <ul>{doc.history.map(item => <li key={item.version}><Link href={`/admin/legal/${doc.doc_type}/${item.version}`}>الإصدار {number(item.version)}</Link> — {dateFormat.format(new Date(item.published_at))}</li>)}</ul></details>}
  </section>;
}
