'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { aboutFileHref, ABOUT_KIND_LABELS, type AboutDocument } from '@/lib/about/data';
import { pagesLabel } from '@/lib/about/format';
import { formatSize } from '@/lib/product/file-types';

// pdf.js (about 400 kB) and its worker load only when a visitor opens a file, never with the page.
type PdfModule = typeof import('pdfjs-dist');
let pdfModule: Promise<PdfModule> | null = null;
function loadPdf(): Promise<PdfModule> {
  pdfModule ??= import('pdfjs-dist').then(module => {
    module.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    return module;
  });
  return pdfModule;
}

const ZOOMS = [0.75, 1, 1.25, 1.5] as const;
const REMEMBER = (id: string) => `raz-about-page:${id}`;
const rememberedPage = (id: string, total: number) => {
  try { const n = Number(localStorage.getItem(REMEMBER(id))); return Number.isInteger(n) && n >= 1 && n <= total ? n : 1; } catch { return 1; }
};
const remember = (id: string, page: number) => { try { localStorage.setItem(REMEMBER(id), String(page)); } catch { /* private mode: the page is simply not remembered */ } };
const plain = (value: string) => value.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g, '').toLowerCase();

function Icon({ d, fill = false }: { d: string; fill?: boolean }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={d} /></svg>;
}

function PageCanvas({ pdf, page, width, label }: { pdf: PDFDocumentProxy; page: number; width: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let task: { cancel(): void; promise: Promise<unknown> } | null = null; let stopped = false;
    (async () => {
      const proxy = await pdf.getPage(page);
      if (stopped || !canvas.current) return;
      const base = proxy.getViewport({ scale: 1 });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = proxy.getViewport({ scale: (width / base.width) * ratio });
      const target = canvas.current;
      target.width = Math.floor(viewport.width); target.height = Math.floor(viewport.height);
      target.style.width = `${width}px`; target.style.height = `${Math.round((width / base.width) * base.height)}px`;
      task = proxy.render({ canvas: target, viewport });
      try { await task.promise; } catch { /* a cancelled render: the next page or size replaces it */ }
    })().catch(() => {});
    return () => { stopped = true; task?.cancel(); };
  }, [pdf, page, width]);
  return <canvas ref={canvas} dir="ltr" role="img" aria-label={label} className="about-page-canvas" />;
}

function Thumb({ pdf, n, active, onPick, label }: { pdf: PDFDocumentProxy; n: number; active: boolean; onPick: () => void; label: string }) {
  const box = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = box.current; if (!node) return;
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); watcher.disconnect(); } }, { rootMargin: '200px' });
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let stopped = false; let task: { cancel(): void; promise: Promise<unknown> } | null = null;
    (async () => {
      const proxy = await pdf.getPage(n);
      if (stopped || !canvas.current) return;
      const base = proxy.getViewport({ scale: 1 });
      const viewport = proxy.getViewport({ scale: (96 * 2) / base.width });
      canvas.current.width = Math.floor(viewport.width); canvas.current.height = Math.floor(viewport.height);
      task = proxy.render({ canvas: canvas.current, viewport });
      try { await task.promise; } catch { /* cancelled */ }
    })().catch(() => {});
    return () => { stopped = true; task?.cancel(); };
  }, [visible, pdf, n]);
  useEffect(() => { if (active) box.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return <button ref={box} type="button" className="about-thumb" aria-current={active ? 'page' : undefined} aria-label={label} onClick={onPick}>
    <canvas ref={canvas} dir="ltr" aria-hidden="true" /><span>{n}</span>
  </button>;
}

export function PdfReader({ doc, onClose }: { doc: AboutDocument; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const texts = useRef<string[] | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [stageWidth, setStageWidth] = useState(640);
  const [copied, setCopied] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<number[] | null>(null);
  const total = doc.page_count;

  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);

  useEffect(() => {
    let cancelled = false; let task: { destroy(): Promise<void> } | null = null;
    (async () => {
      const lib = await loadPdf();
      // One request for the whole file (10 MB at most): the address is a short-lived signed one, so ranges and streaming would only repeat the lookup.
      const loading = lib.getDocument({ url: aboutFileHref(doc.id), disableRange: true, disableStream: true });
      task = loading;
      const loaded = await loading.promise;
      if (cancelled) return;
      setPdf(loaded); setPage(rememberedPage(doc.id, loaded.numPages));
    })().catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; void task?.destroy(); };
  }, [doc.id]);

  useEffect(() => { if (pdf) remember(doc.id, page); }, [pdf, doc.id, page]);

  useEffect(() => {
    const node = stage.current; if (!node) return;
    const measure = () => setStageWidth(Math.max(240, node.clientWidth - 32));
    measure();
    const watcher = new ResizeObserver(measure); watcher.observe(node);
    return () => watcher.disconnect();
  }, [pdf]);
  useEffect(() => { stage.current?.scrollTo({ top: 0 }); }, [page, zoom]);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), 2500); return () => clearTimeout(t); }, [copied]);

  const go = useCallback((n: number) => setPage(Math.min(total, Math.max(1, n))), [total]);
  const zoomIndex = ZOOMS.indexOf(zoom as (typeof ZOOMS)[number]);
  const width = Math.min(stageWidth, 820) * zoom;

  async function runSearch(event: React.FormEvent) {
    event.preventDefault();
    const needle = plain(query.trim());
    if (!pdf || !needle) { setHits(null); return; }
    setSearching(true);
    try {
      if (!texts.current) {
        const all: string[] = [];
        for (let n = 1; n <= pdf.numPages; n += 1) {
          const content = await (await pdf.getPage(n)).getTextContent();
          all.push(plain(content.items.map(item => 'str' in item ? item.str : '').join(' ')));
        }
        texts.current = all;
      }
      const found = texts.current.flatMap((text, i) => text.includes(needle) ? [i + 1] : []);
      setHits(found);
      const next = found.find(n => n > page) ?? found[0];
      if (next) go(next);
    } catch { setHits([]); } finally { setSearching(false); }
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(`${location.origin}/about?doc=${doc.id}`); setCopied(true); } catch { /* clipboard blocked: the address bar already holds the link */ }
  }
  function keys(event: React.KeyboardEvent) {
    if (event.target instanceof HTMLInputElement) return;
    // The page is right to left: the arrow that points left moves forward.
    if (event.key === 'ArrowLeft') { event.preventDefault(); go(page + 1); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); go(page - 1); }
    else if (event.key === 'Home') { event.preventDefault(); go(1); }
    else if (event.key === 'End') { event.preventDefault(); go(total); }
  }

  return <dialog ref={dialog} className="about-reader" aria-labelledby="about-reader-title" onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={keys}>
    <div className="about-reader-bar">
      <button type="button" className="about-rb" aria-label="إغلاق القارئ" onClick={onClose}><Icon d="M6 6l12 12M18 6L6 18" /></button>
      <div className="about-reader-title"><strong id="about-reader-title">{doc.title}</strong><span>{ABOUT_KIND_LABELS[doc.kind]}، {pagesLabel(total)}، {formatSize(doc.size_bytes)}</span></div>
      <div className="about-reader-pager" role="group" aria-label="التنقل بين الصفحات">
        <button type="button" className="about-rb" aria-label="الصفحة السابقة" disabled={page <= 1} onClick={() => go(page - 1)}><Icon d="M9 6l6 6-6 6" /></button>
        <span aria-live="polite" dir="ltr">{page} / {total}</span>
        <button type="button" className="about-rb" aria-label="الصفحة التالية" disabled={page >= total} onClick={() => go(page + 1)}><Icon d="M15 6l-6 6 6 6" /></button>
      </div>
      <div className="about-reader-tools">
        <button type="button" className="about-rb" aria-label="بحث داخل الملف" aria-expanded={hits !== null || searching} onClick={() => { setHits(h => h === null ? [] : null); setTimeout(() => search.current?.focus(), 0); }}><Icon d="M16 16l4.5 4.5M11 17a6 6 0 1 1 0-12 6 6 0 0 1 0 12z" /></button>
        <button type="button" className="about-rb" aria-label="تصغير" disabled={zoomIndex <= 0} onClick={() => setZoom(ZOOMS[Math.max(0, zoomIndex - 1)])}><Icon d="M6 12h12" /></button>
        <span className="about-zoom">{Math.round(zoom * 100)}%</span>
        <button type="button" className="about-rb" aria-label="تكبير" disabled={zoomIndex >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, zoomIndex + 1)])}><Icon d="M6 12h12M12 6v12" /></button>
        <button type="button" className="about-rb about-rb-full" aria-label="ملء الشاشة" onClick={() => { const node = dialog.current; if (!node) return; if (document.fullscreenElement) void document.exitFullscreen(); else void node.requestFullscreen?.(); }}><Icon d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></button>
        <button type="button" className="about-rb" aria-label={copied ? 'تم نسخ الرابط' : 'نسخ رابط الملف'} onClick={copyLink}><Icon d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></button>
        {doc.allow_download
          ? <a className="about-download" href={aboutFileHref(doc.id, true)} download={doc.file_name}><Icon d="M12 4v11M7 11l5 5 5-5M5 20h14" />تنزيل</a>
          : <span className="about-readonly"><Icon d="M8 11V8a4 4 0 0 1 8 0v3M5 11h14v9H5z" />للقراءة هنا فقط</span>}
      </div>
    </div>
    {hits !== null && <form className="about-search" onSubmit={runSearch} role="search" aria-label="بحث داخل الملف">
      <label htmlFor="about-search-input" className="visually-hidden">ابحث عن كلمة في الملف</label>
      <input id="about-search-input" ref={search} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث عن كلمة في الملف" maxLength={80} />
      <button type="submit" disabled={searching || !pdf}>{searching ? 'جارٍ البحث' : 'بحث'}</button>
      <span role="status">{hits.length > 0 ? `وُجدت في ${hits.length === 1 ? 'صفحة واحدة' : `${hits.length} صفحات`}: ${hits.slice(0, 12).join('، ')}` : query.trim() && !searching && texts.current ? 'لا توجد نتيجة في هذا الملف.' : ''}</span>
    </form>}
    <div className="about-reader-body">
      <div className="about-reader-rail" role="group" aria-label="صفحات الملف">
        {pdf && Array.from({ length: total }, (_, i) => i + 1).map(n => <Thumb key={n} pdf={pdf} n={n} active={n === page} onPick={() => go(n)} label={`الصفحة ${n}`} />)}
      </div>
      <div className="about-reader-stage" ref={stage} role="region" aria-label="صفحة الملف" tabIndex={0}>
        {failed ? <div className="about-reader-state" role="alert"><strong>تعذر فتح الملف هنا</strong><p>تحقق من اتصالك ثم أعد المحاولة.</p><a className="button" href={aboutFileHref(doc.id)} target="_blank" rel="noopener">فتحه في نافذة جديدة</a></div>
          : !pdf ? <div className="about-reader-state" role="status"><strong>جارٍ فتح الملف</strong><p>{pagesLabel(total)}، {formatSize(doc.size_bytes)}</p></div>
          : <PageCanvas pdf={pdf} page={page} width={width} label={`${doc.title}، الصفحة ${page} من ${total}`} />}
      </div>
    </div>
    <div className="about-reader-foot">
      <span>الصفحة {page} من {total}</span>
      <div className="about-progress" role="progressbar" aria-label="التقدم في القراءة" aria-valuemin={1} aria-valuemax={total} aria-valuenow={page}><span style={{ inlineSize: `${(page / total) * 100}%` }} /></div>
      <span className="about-remember">نحفظ آخر صفحة قرأتها على هذا الجهاز</span>
    </div>
  </dialog>;
}
