'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ABOUT_BUCKET, ABOUT_KINDS, ABOUT_KIND_LABELS, ABOUT_MAX_BYTES, ABOUT_MAX_PAGES, checkAboutFile, looksLikePdf, type AboutKind } from '@/lib/about/data';
import { pagesLabel } from '@/lib/about/format';
import { publishUploadedAboutDocument, refreshAboutDocuments } from '@/lib/about/actions';
import { formatSize } from '@/lib/product/file-types';

// The browser Supabase client and pdf.js (only to count pages) load when a file is chosen, not with the page.
const loadSupabase = () => import('@/lib/supabase/browser').then(module => module.browserSupabase());

type Picked = { file: File; pages: number };

function uploadError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === '42501') return 'لا تملك صلاحية رفع ملف تعريفي.';
  if (code === '23514') return 'بلغت الحد الأقصى من الملفات (40). أرشف ملفًا قديمًا أولًا.';
  if (code === '22023') return 'تعذر قبول الملف. تحقق من نوعه وحجمه وعدد صفحاته.';
  return 'تعذر رفع الملف. تحقق من اتصالك وأعد المحاولة.';
}

async function countPages(file: File): Promise<number> {
  const lib = await import('pdfjs-dist');
  lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try { return (await task.promise).numPages; } finally { void task.destroy(); }
}

export function AboutUpload() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<AboutKind>('profile');

  async function choose(file: File | undefined) {
    if (!file) return;
    setError(''); setMessage(''); setPicked(null);
    const check = checkAboutFile(file.name, file.size, file.type || 'application/pdf');
    if (!check.ok) { setError(check.message); return; }
    try {
      if (!looksLikePdf(new Uint8Array(await file.slice(0, 8).arrayBuffer()))) { setError('الملف ليس PDF سليمًا.'); return; }
      const pages = await countPages(file);
      if (pages > ABOUT_MAX_PAGES) { setError(`الملف أكثر من ${ABOUT_MAX_PAGES} صفحة. قسّمه إلى ملفين.`); return; }
      setPicked({ file, pages });
      if (!title) setTitle(file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 120));
    } catch { setError('تعذر قراءة الملف. قد يكون محميًا بكلمة مرور أو تالفًا.'); }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!picked || busyRef.current) return;
    const form = new FormData(event.currentTarget);
    const publish = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-publish') === 'yes';
    const cleanTitle = String(form.get('title') ?? '').trim();
    if (cleanTitle.length < 3) { setError('اكتب عنوانًا من 3 أحرف على الأقل.'); return; }
    busyRef.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const db = await loadSupabase();
      const prepared = await db.rpc('about_doc_prepare', {
        doc_kind: String(form.get('kind')), doc_title: cleanTitle, doc_description: String(form.get('description') ?? '').trim(),
        name: picked.file.name, mime: 'application/pdf', size: picked.file.size, pages: picked.pages,
        download: form.get('download') === 'on', make_featured: form.get('featured') === 'on',
      });
      if (prepared.error || !prepared.data) { setError(uploadError(prepared.error)); return; }
      const { id, path } = prepared.data as { id: string; path: string };
      const signed = await db.storage.from(ABOUT_BUCKET).createSignedUploadUrl(path);
      if (signed.error || !signed.data) { setError('تعذر بدء الرفع. أعد المحاولة.'); return; }
      const sent = await db.storage.from(ABOUT_BUCKET).uploadToSignedUrl(path, signed.data.token, picked.file, { contentType: 'application/pdf', upsert: false });
      if (sent.error) { setError('تعذر رفع الملف. أعد المحاولة.'); return; }
      const confirmed = await db.rpc('about_doc_confirm', { target: id });
      if (confirmed.error) { setError(uploadError(confirmed.error)); return; }
      const result = publish ? await publishUploadedAboutDocument(id) : (await refreshAboutDocuments(), { message: 'حُفظ الملف مسودة ولا يظهر للزوار بعد.' });
      if ('error' in result && result.error) setError(result.error); else setMessage(result.message ?? '');
      setPicked(null); setTitle(''); if (input.current) input.current.value = '';
      router.refresh();
    } catch { setError('تعذر رفع الملف. تحقق من اتصالك وأعد المحاولة.'); }
    finally { busyRef.current = false; setBusy(false); }
  }

  return <section className="panel about-upload" aria-labelledby="about-upload-title">
    <h2 id="about-upload-title">رفع ملف جديد</h2>
    <div className={`about-drop${dragging ? ' about-drop-over' : ''}`}
      onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); setDragging(false); void choose(event.dataTransfer.files[0]); }}>
      <p><strong>{picked ? picked.file.name : 'اسحب ملف PDF إلى هنا'}</strong></p>
      <p className="hint">{picked ? `${pagesLabel(picked.pages)}، ${formatSize(picked.file.size)}` : `PDF فقط، حتى ${formatSize(ABOUT_MAX_BYTES)} و${ABOUT_MAX_PAGES} صفحة`}</p>
      <label className="button about-drop-button">{picked ? 'اختيار ملف آخر' : 'اختيار ملف'}
        <input ref={input} className="visually-hidden" type="file" accept="application/pdf,.pdf" onChange={event => void choose(event.target.files?.[0])} /></label>
    </div>
    {picked && <form className="product-form about-upload-form" onSubmit={event => void submit(event)} aria-busy={busy}>
      <fieldset disabled={busy}>
        <label>العنوان<input name="title" required minLength={3} maxLength={120} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>وصف قصير (اختياري)<textarea name="description" maxLength={300} rows={3} /></label>
        <label>النوع<select name="kind" value={kind} onChange={event => setKind(event.target.value as AboutKind)}>
          {ABOUT_KINDS.map(k => <option key={k} value={k}>{ABOUT_KIND_LABELS[k]}</option>)}</select></label>
        <label className="product-check"><input type="checkbox" name="download" />السماح للزائر بتنزيل الملف</label>
        <label className="product-check"><input type="checkbox" name="featured" />عرضه أولًا في الصفحة</label>
        <p className="hint">الملف المعروض للقراءة فقط في الصفحة. من لا يُسمح له بالتنزيل لا يرى زر التنزيل، لكن من يريد حفظ ما يراه يستطيع ذلك، فلا تنشر هنا ما يجب أن يبقى سريًا.</p>
        <div className="about-upload-actions">
          <button className="button" type="submit" data-publish="yes">{busy ? 'جارٍ الرفع…' : 'انشر الآن'}</button>
          <button className="button secondary" type="submit" data-publish="no">احفظ كمسودة</button>
        </div>
      </fieldset>
    </form>}
    {error && <p role="alert" className="product-error">{error}</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
