'use client';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { aboutTabs, ABOUT_KIND_LABELS, ABOUT_KIND_TINT, type AboutDocument, type AboutKind } from '@/lib/about/data';
import { pagesLabel } from '@/lib/about/format';
import { formatSize } from '@/lib/product/file-types';

// The reader (and with it pdf.js) is only fetched when a file is opened.
const PdfReader = dynamic(() => import('./pdf-reader').then(module => module.PdfReader), { ssr: false });

function DrawnCover({ kind, size }: { kind: AboutKind; size: 'large' | 'card' }) {
  const { tint, band } = ABOUT_KIND_TINT[kind];
  return <span className={`about-cover about-cover-${size}`} style={{ background: tint }} aria-hidden="true">
    <span className="about-sheet about-sheet-back" /><span className="about-sheet about-sheet-mid" />
    <span className="about-sheet about-sheet-front"><i style={{ background: band }} /><i /><i /><i /><b /></span>
  </span>;
}

function Meta({ doc }: { doc: AboutDocument }) {
  return <>{pagesLabel(doc.page_count)}، {formatSize(doc.size_bytes)}</>;
}

export function AboutLibrary({ docs, initialId }: { docs: AboutDocument[]; initialId?: string }) {
  const tabs = aboutTabs(docs);
  const [tab, setTab] = useState<'all' | AboutKind>('all');
  const [openId, setOpenId] = useState<string | null>(docs.some(d => d.id === initialId) ? initialId! : null);
  const opener = useRef<HTMLElement | null>(null);
  const shown = docs.filter(d => tab === 'all' || d.kind === tab);
  const featured = shown.find(d => d.featured) ?? shown[0];
  const rest = shown.filter(d => d !== featured);
  const open = docs.find(d => d.id === openId) ?? null;

  function openDoc(doc: AboutDocument) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpenId(doc.id);
    history.replaceState(null, '', `/about?doc=${doc.id}`);
  }
  function closeDoc() {
    setOpenId(null);
    history.replaceState(null, '', '/about');
    setTimeout(() => opener.current?.focus(), 0);
  }
  useEffect(() => { if (open) document.documentElement.classList.add('about-reading'); return () => document.documentElement.classList.remove('about-reading'); }, [open]);

  function moveTab(event: React.KeyboardEvent, index: number) {
    // Right to left: the arrow pointing left is «next».
    const step = event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = tabs[(index + step + tabs.length) % tabs.length];
    setTab(next.id);
    document.getElementById(`about-tab-${next.id}`)?.focus();
  }

  return <div className={tabs.length > 2 ? 'about-library' : 'about-library about-library-plain'}>
    <div className="container">
      {tabs.length > 2 && <div className="about-tabs" role="tablist" aria-label="أنواع الملفات">
        {tabs.map((t, index) => <button key={t.id} id={`about-tab-${t.id}`} type="button" role="tab" aria-selected={tab === t.id} aria-controls="about-panel" tabIndex={tab === t.id ? 0 : -1}
          onClick={() => setTab(t.id)} onKeyDown={event => moveTab(event, index)}>{t.label}<span>{t.count}</span></button>)}
      </div>}
      <div id="about-panel" role={tabs.length > 2 ? 'tabpanel' : undefined} aria-labelledby={tabs.length > 2 ? `about-tab-${tab}` : undefined} className="about-panel">
        {featured && <article className="about-featured">
          <button type="button" className="about-fan" onClick={() => openDoc(featured)} aria-label={`قراءة ${featured.title}`}><DrawnCover kind={featured.kind} size="large" /></button>
          <div>
            <span className="about-kind">{ABOUT_KIND_LABELS[featured.kind]}</span>
            <h2>{featured.title}</h2>
            {featured.description && <p>{featured.description}</p>}
            <div className="about-featured-actions">
              <button type="button" className="about-read" onClick={() => openDoc(featured)}>اقرأ الآن</button>
              <span><Meta doc={featured} /></span>
            </div>
          </div>
        </article>}
        {rest.length > 0 && <ul className="about-grid">
          {rest.map(doc => <li key={doc.id}>
            <button type="button" className="about-card" onClick={() => openDoc(doc)} aria-label={`قراءة ${doc.title}`}>
              <span className="about-card-art"><DrawnCover kind={doc.kind} size="card" /><span className="about-kind about-kind-on-art">{ABOUT_KIND_LABELS[doc.kind]}</span></span>
              <span className="about-card-text"><strong>{doc.title}</strong>{doc.description && <span>{doc.description}</span>}</span>
              <span className="about-card-foot"><span><Meta doc={doc} /></span><span className="about-read-pill">اقرأ الآن</span></span>
            </button>
          </li>)}
        </ul>}
      </div>
    </div>
    {open && <PdfReader doc={open} onClose={closeDoc} />}
  </div>;
}
