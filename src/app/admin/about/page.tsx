import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/access/server';
import { hasPermission } from '@/lib/access/types';
import { ABOUT_KINDS, ABOUT_KIND_LABELS, ABOUT_STATUS_LABELS, parseAboutList, type AboutDocument, type AboutStatus } from '@/lib/about/data';
import { setAboutDocumentStatus, updateAboutDocument } from '@/lib/about/actions';
import { pagesLabel } from '@/lib/about/format';
import { ActionForm } from '@/components/product/action-form';
import { AboutUpload } from '@/components/about/about-upload';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { formatDateTime } from '@/lib/format/locale';
import { formatSize } from '@/lib/product/file-types';
import '@/components/product/product.css';
import '@/components/about/about-admin.css';

export const metadata = { title: 'المحتوى التعريفي' };
export const dynamic = 'force-dynamic';
const TONE: Record<AboutStatus, BadgeTone> = { published: 'success', draft: 'warning', archived: 'neutral' };

// Allowed moves, mirrored from the database: draft→published/archived, published→draft/archived, archived→draft.
const MOVES: Record<AboutStatus, { to: AboutStatus; label: string; confirm?: string }[]> = {
  draft: [{ to: 'published', label: 'نشر' }, { to: 'archived', label: 'أرشفة' }],
  published: [{ to: 'draft', label: 'إعادة لمسودة', confirm: 'سيختفي الملف من صفحة «تعرّف على راز» فور الحفظ.' }, { to: 'archived', label: 'أرشفة', confirm: 'سيختفي الملف من صفحة «تعرّف على راز» فور الحفظ. يمكن استعادته مسودة لاحقًا.' }],
  archived: [{ to: 'draft', label: 'استعادة كمسودة' }],
};

export default async function AboutAdmin() {
  const { db, context } = await requireStaff();
  if (!hasPermission(context, 'legal.manage')) redirect('/access-denied?portal=staff');
  const { data, error } = await db.rpc('about_docs_admin');
  if (error) throw new Error('About documents unavailable');
  const docs = parseAboutList(data);
  const published = docs.filter(d => d.status === 'published').length;
  return <div className="product-shell about-admin">
    <PageHeader title="المحتوى التعريفي" total={docs.length}
      description={<>ملفات PDF تعريفية عن المركز (ملف تعريفي، أدلة، سياسات). تظهر للزوار في صفحة <Link href="/about">تعرّف على راز</Link> بعد نشرها، وتُقرأ داخل الموقع دون مغادرته. هذه ليست مواد الدورات.</>} />
    {published === 0 && <p className="notice" role="status">لا يوجد ملف منشور. الصفحة العامة غير ظاهرة وروابطها مخفية حتى تنشر أول ملف.</p>}
    <AboutUpload />
    <section aria-labelledby="about-list-title">
      <h2 id="about-list-title">الملفات</h2>
      {!docs.length ? <EmptyState text="لم يُرفع أي ملف بعد." /> : <ul className="about-admin-list">{docs.map(doc => <Row key={doc.id} doc={doc} />)}</ul>}
    </section>
  </div>;
}

function Row({ doc }: { doc: AboutDocument }) {
  return <li className="panel about-admin-row">
    <div className="about-admin-head">
      <div><strong>{doc.title}</strong>
        <span className="hint">{ABOUT_KIND_LABELS[doc.kind]}، {pagesLabel(doc.page_count)}، {formatSize(doc.size_bytes)}، {doc.allow_download ? 'التنزيل مسموح' : 'للقراءة فقط'}{doc.featured ? '، معروض أولًا' : ''}</span>
        <span className="hint">آخر تعديل {formatDateTime(new Date(doc.updated_at))}</span></div>
      <Badge tone={TONE[doc.status]}>{ABOUT_STATUS_LABELS[doc.status]}</Badge>
    </div>
    {!doc.file_ready && <p className="notice" role="status">لم يكتمل رفع هذا الملف، فلا يمكن نشره. ارفعه من جديد.</p>}
    <div className="about-admin-actions">
      {doc.file_ready && MOVES[doc.status].map(move => <ActionForm key={move.to} action={setAboutDocumentStatus} label={move.label}
        confirm={move.confirm ? { title: move.label, lead: move.confirm, confirmLabel: 'تأكيد', tone: move.to === 'archived' ? 'danger' : 'primary' } : undefined}>
        <input type="hidden" name="id" value={doc.id} /><input type="hidden" name="revision" value={doc.revision} /><input type="hidden" name="status" value={move.to} />
      </ActionForm>)}
      {doc.file_ready && doc.status !== 'archived' && <Link className="button secondary" href={`/about/files/${doc.id}`} target="_blank" prefetch={false}>معاينة الملف</Link>}
    </div>
    <details><summary>تعديل البيانات</summary>
      <ActionForm action={updateAboutDocument} label="حفظ التعديلات">
        <input type="hidden" name="id" value={doc.id} /><input type="hidden" name="revision" value={doc.revision} />
        <label>العنوان<input name="title" required minLength={3} maxLength={120} defaultValue={doc.title} /></label>
        <label>الوصف<textarea name="description" maxLength={300} rows={3} defaultValue={doc.description} /></label>
        <label>النوع<select name="kind" defaultValue={doc.kind}>{ABOUT_KINDS.map(k => <option key={k} value={k}>{ABOUT_KIND_LABELS[k]}</option>)}</select></label>
        <label className="product-check"><input type="checkbox" name="download" defaultChecked={doc.allow_download} />السماح للزائر بتنزيل الملف</label>
        <label className="product-check"><input type="checkbox" name="featured" defaultChecked={doc.featured} />عرضه أولًا في الصفحة</label>
      </ActionForm>
    </details>
  </li>;
}
