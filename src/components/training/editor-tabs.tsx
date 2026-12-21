'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { nextRtlTrainingTabIndex } from '@/lib/training/navigation';

type EditorTab = { id: string; label: string; count?: number; content: React.ReactNode };

/** `mobileSelect` swaps the tab strip for a dropdown under 768px (the offering page has five long labels; other pages keep the strip). */
export function EditorTabs({ tabs, initialTab, label, mobileSelect = false }: { tabs: EditorTab[]; initialTab: string; label: string; mobileSelect?: boolean }) {
  const [selected, setSelected] = useState(tabs.some((tab) => tab.id === initialTab) ? initialTab : tabs[0].id);
  const prefix = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const panels = useRef<Record<string, HTMLDivElement | null>>({});
  const searchParams = useSearchParams();
  const requested = searchParams.get('tab') ?? initialTab;
  const nextSelected = tabs.some((tab) => tab.id === requested) ? requested : tabs[0].id;
  useEffect(() => { setSelected(nextSelected); }, [nextSelected]);
  const requestedField = searchParams.get('focus');
  useEffect(() => {
    const allowed = ['category_id', 'audience', 'outcomes', 'starts_at', 'registration_closes_at', 'registration_opens_at', 'completion_requirements', 'location'];
    if (selected !== nextSelected || !requestedField || !allowed.includes(requestedField)) return;
    const target = panels.current[selected]?.querySelector<HTMLElement>(`[name="${requestedField}"]`);
    if (!target) return;
    let section = target.closest('details');
    while (section) { section.open = true; section = section.parentElement?.closest('details') ?? null; }
    target.scrollIntoView({ block: 'center' });
    target.focus({ preventScroll: true });
  }, [selected, nextSelected, requestedField]);
  const select = (id: string) => {
    setSelected(id);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', id);
    url.searchParams.delete('focus');
    url.hash = '';
    window.history.replaceState(null, '', url);
  };
  return <div className={mobileSelect ? 'training-editor has-select' : 'training-editor'}>
    {mobileSelect && <label className="training-tabs-select"><span className="visually-hidden">{label}</span><select value={selected} onChange={(event) => select(event.target.value)}>{tabs.map((tab) => <option key={tab.id} value={tab.id}>{tab.label}{typeof tab.count === 'number' ? ` (${tab.count.toLocaleString('ar-SA-u-nu-latn')})` : ''}</option>)}</select></label>}
    <div className="training-editor-tabs" role="tablist" aria-label={label}>{tabs.map((tab, index) => <button
      key={tab.id} id={`${prefix}-tab-${tab.id}`} ref={(node) => { buttons.current[index] = node; }}
      type="button" role="tab" aria-selected={selected === tab.id} aria-controls={`${prefix}-panel-${tab.id}`} tabIndex={selected === tab.id ? 0 : -1}
      onClick={() => select(tab.id)} onKeyDown={(event) => {
        const next = nextRtlTrainingTabIndex(index, tabs.length, event.key);
        if (next === null) return;
        event.preventDefault(); select(tabs[next].id); buttons.current[next]?.focus();
      }}><span>{tab.label}</span>{typeof tab.count === 'number' && <span className="training-tab-count">{tab.count.toLocaleString('ar-SA-u-nu-latn')}</span>}</button>)}</div>
    {tabs.map((tab) => <div key={tab.id} ref={(node) => { panels.current[tab.id] = node; }} id={`${prefix}-panel-${tab.id}`} role="tabpanel" tabIndex={0} aria-labelledby={`${prefix}-tab-${tab.id}`} hidden={selected !== tab.id} className="training-editor-panel">{tab.content}</div>)}
  </div>;
}
