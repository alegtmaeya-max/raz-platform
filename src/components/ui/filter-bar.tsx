import Link from 'next/link';
import type { ReactNode } from 'react';
import { FilterFold } from './filter-fold';

export type FilterOption = { value: string; label: string };
export type FilterField =
  | { kind: 'select'; name: string; label: string; value: string; options: FilterOption[] }
  | { kind: 'date'; name: string; label: string; value: string };

/** Search + 2–3 main lists on one row, the rest behind «فلاتر إضافية», active filters as removable chips. State lives in the URL. */
export function FilterBar({ action, clearHref, submitLabel = 'بحث', search, primary = [], extra = [], hidden = {}, children }: {
  action: string;
  /** Where «مسح» goes; defaults to the bare page (pass it when a tab or sort must survive). */
  clearHref?: string;
  /** The apply button: «بحث» on lists searched by name, «تصفية» on lists filtered by state and date. */
  submitLabel?: string;
  search?: { name: string; label: string; value: string; placeholder?: string };
  primary?: FilterField[];
  extra?: FilterField[];
  /** Params that must survive a new search (sort, dir...). */
  hidden?: Record<string, string | undefined>;
  children?: ReactNode;
}) {
  const fields = [...primary, ...extra];
  const current = new URLSearchParams();
  if (search?.value) current.set(search.name, search.value);
  for (const f of fields) if (f.value) current.set(f.name, f.value);
  for (const [k, v] of Object.entries(hidden)) if (v) current.set(k, v);
  const without = (name: string) => { const next = new URLSearchParams(current); next.delete(name); return next.size ? `${action}?${next}` : action; };
  const clear = clearHref ?? action;
  const chips: Array<{ name: string; text: string }> = [];
  if (search?.value) chips.push({ name: search.name, text: `${search.label}: ${search.value}` });
  for (const f of fields) {
    if (!f.value) continue;
    const text = f.kind === 'select' ? f.options.find(o => o.value === f.value)?.label ?? f.value : f.value;
    chips.push({ name: f.name, text: `${f.label}: ${text}` });
  }
  const control = (f: FilterField) => <label key={f.name} className="ui-field">
    <span>{f.label}</span>
    {f.kind === 'select'
      ? <select name={f.name} defaultValue={f.value}>{f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      : <input type="date" lang="en-ZA" dir="ltr" name={f.name} defaultValue={f.value} />}
  </label>;
  return <>
    <form method="get" action={action} className="ui-filter-bar" role="search">
      <FilterFold>
        <div className="ui-filter-row">
          {search && <label className="ui-field ui-field-search"><span>{search.label}</span><input type="search" name={search.name} defaultValue={search.value} placeholder={search.placeholder} autoComplete="off" /></label>}
          {primary.map(control)}
          {/* The extra fields stay in the form even while folded, so they are still submitted. */}
          {extra.length > 0 && <details className="ui-filter-more" open={extra.some(f => f.value)}><summary>فلاتر إضافية</summary><div className="ui-filter-extra">{extra.map(control)}</div></details>}
          {Object.entries(hidden).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}
          <button type="submit" className="button">{submitLabel}</button>
          {chips.length > 0 && <Link prefetch={false} className="button ghost" href={clear}>مسح</Link>}
        </div>
        {children}
      </FilterFold>
    </form>
    {chips.length > 0 && <ul className="ui-chips" aria-label="الفلاتر النشطة">{chips.map(c => <li key={c.name}><span>{c.text}</span><Link prefetch={false} href={without(c.name)} aria-label={`إزالة ${c.text}`}>×</Link></li>)}</ul>}
  </>;
}
