'use client';
import { useEffect, useRef, type ReactNode } from 'react';

// On a phone the whole filter bar folds into one «الفلاتر» button; on wider screens it is always open.
// It renders open (so server HTML and no-JS users see every field) and folds itself on small screens after hydration.
export function FilterFold({ children, label = 'الفلاتر' }: { children: ReactNode; label?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const sync = () => { if (ref.current) ref.current.open = !query.matches; };
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  return <details ref={ref} className="ui-filter-fold" open><summary>{label}</summary><div className="ui-filter-fold-body">{children}</div></details>;
}
