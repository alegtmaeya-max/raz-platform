'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

type EditorTab = { id: string; label: string; count?: number; content: React.ReactNode };

export function EditorTabs({ tabs, initialTab, label }: { tabs: EditorTab[]; initialTab: string; label: string }) {
  const [selected, setSelected] = useState(tabs.some((tab) => tab.id === initialTab) ? initialTab : tabs[0].id);
  const prefix = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const searchParams = useSearchParams();
  const requested = searchParams.get('tab') ?? initialTab;
  const nextSelected = tabs.some((tab) => tab.id === requested) ? requested : tabs[0].id;
  useEffect(() => { setSelected(nextSelected); }, [nextSelected]);
  const select = (id: string) => {
    setSelected(id);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', id);
    url.hash = '';
    window.history.replaceState(null, '', url);
  };
  return <div className="training-editor">
    <div className="training-editor-tabs" role="tablist" aria-label={label}>{tabs.map((tab, index) => <button
      key={tab.id} id={`${prefix}-tab-${tab.id}`} ref={(node) => { buttons.current[index] = node; }}
      type="button" role="tab" aria-selected={selected === tab.id} aria-controls={`${prefix}-panel-${tab.id}`} tabIndex={selected === tab.id ? 0 : -1}
      onClick={() => select(tab.id)} onKeyDown={(event) => {
        let next = index;
        if (event.key === 'ArrowLeft') next = (index + 1) % tabs.length;
        else if (event.key === 'ArrowRight') next = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        else return;
        event.preventDefault(); select(tabs[next].id); buttons.current[next]?.focus();
      }}><span>{tab.label}</span>{typeof tab.count === 'number' && <span className="training-tab-count">{tab.count.toLocaleString('ar-SA')}</span>}</button>)}</div>
    {tabs.map((tab) => <div key={tab.id} id={`${prefix}-panel-${tab.id}`} role="tabpanel" tabIndex={0} aria-labelledby={`${prefix}-tab-${tab.id}`} hidden={selected !== tab.id} className="training-editor-panel">{tab.content}</div>)}
  </div>;
}
