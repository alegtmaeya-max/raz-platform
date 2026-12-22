'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ACCEPT_ATTRIBUTE, ALLOWED_LABEL, checkFile, FILE_BUCKET, formatSize, type FileItem } from '@/lib/product/file-types';

// Package 13: the Supabase client (about 50 kB gzip) loads only when a file is uploaded, opened or removed, not with the page.
const loadSupabase = () => import('@/lib/supabase/browser').then((module) => module.browserSupabase());

type Props = {
  purpose: 'material' | 'submission'; parent: string; files: FileItem[];
  canUpload: boolean; canRemove?: boolean; submissionRequest?: string; limit: number;
};

function uploadError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === '42501') return 'لا تملك صلاحية رفع الملف أو انتهى الوقت المتاح للتسليم.';
  if (code === '23514') return 'لا يسمح الوضع الحالي بإضافة ملف (الحد الأقصى أو انتهاء موعد التسليم).';
  if (code === '23505') return 'سُلّمت هذه النسخة بالفعل ولا يمكن إضافة ملفات إليها.';
  if (code === '22023') return 'تعذر قبول الملف. تحقق من نوعه وحجمه.';
  return 'تعذر رفع الملف. تحقق من اتصالك وأعد المحاولة.';
}

export function FileAttachments({ purpose, parent, files, canUpload, canRemove = false, submissionRequest, limit }: Props) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function choose(selected: File | undefined) {
    if (!selected || busyRef.current) return;
    setError(''); setMessage('');
    const check = checkFile(selected.name, selected.size);
    if (!check.ok) { setError(check.message); if (input.current) input.current.value = ''; return; }
    busyRef.current = true; setBusy(true);
    try {
      const db = await loadSupabase();
      const prepared = await db.rpc('file_upload_prepare', { purpose, parent, file_name: selected.name, mime: check.mime, size: selected.size, submission_request: submissionRequest ?? null });
      if (prepared.error || !prepared.data) { setError(uploadError(prepared.error)); return; }
      const { id, path } = prepared.data as { id: string; path: string };
      const signed = await db.storage.from(FILE_BUCKET).createSignedUploadUrl(path);
      if (signed.error || !signed.data) { setError('تعذر بدء الرفع. أعد المحاولة.'); return; }
      const sent = await db.storage.from(FILE_BUCKET).uploadToSignedUrl(path, signed.data.token, selected, { contentType: check.mime, upsert: false });
      if (sent.error) { setError('تعذر رفع الملف. أعد المحاولة.'); return; }
      const confirmed = await db.rpc('file_upload_confirm', { target: id });
      if (confirmed.error) { setError(uploadError(confirmed.error)); return; }
      setMessage('تم رفع الملف.');
      router.refresh();
    } catch { setError('تعذر رفع الملف. تحقق من اتصالك وأعد المحاولة.'); }
    finally { busyRef.current = false; setBusy(false); if (input.current) input.current.value = ''; }
  }

  async function download(file: FileItem) {
    setError('');
    const { data, error: signError } = await (await loadSupabase()).storage.from(FILE_BUCKET).createSignedUrl(file.id, 60, { download: file.name });
    if (signError || !data) { setError('تعذر فتح الملف. أعد المحاولة.'); return; }
    window.location.assign(data.signedUrl);
  }

  async function remove(file: FileItem) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    const { error: removeError } = await (await loadSupabase()).rpc('file_remove', { target: file.id });
    busyRef.current = false; setBusy(false);
    if (removeError) { setError('تعذرت إزالة الملف.'); return; }
    router.refresh();
  }

  return <div className="file-attachments">
    {files.length > 0 && <ul aria-label="الملفات المرفقة">{files.map(file => <li key={file.id}>
      <span dir="auto">{file.name}</span> <small>({formatSize(file.size)})</small>{' '}
      <button className="button secondary" type="button" onClick={() => download(file)}>تنزيل</button>
      {canRemove && <> <button className="button secondary" type="button" onClick={() => remove(file)} disabled={busy}>إزالة</button></>}
    </li>)}</ul>}
    {canUpload && files.length < limit && <div>
      <label>إرفاق ملف<input ref={input} type="file" accept={ACCEPT_ATTRIBUTE} disabled={busy} onChange={event => choose(event.target.files?.[0])} /></label>
      <p className="hint">{ALLOWED_LABEL}.</p>
    </div>}
    <div role="status" aria-live="polite">{busy && <p>جارٍ رفع الملف…</p>}{message && <p>{message}</p>}{error && <p className="product-error" role="alert">{error}</p>}</div>
  </div>;
}
