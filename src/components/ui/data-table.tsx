import Link from 'next/link';
import type { ComponentProps, Key, ReactNode } from 'react';
import { formatNumber } from '@/lib/format/plural';

export type Column<T> = {
  key: string;
  /** Plain text: it is also the label shown beside the value when the row becomes a card on a phone. */
  label: string;
  cell: (row: T) => ReactNode;
  /** Set only when the data behind the table can really be ordered by this column across ALL results. */
  sort?: string;
  align?: 'start' | 'end' | 'center';
  className?: string;
  /** Hidden from the phone card (for example the actions column keeps its own row). */
  hideLabel?: boolean;
  /** What the column counts, shown as the header's tooltip (package 11هـ: empty cells are a bare «—», the meaning lives here). */
  title?: string;
};
export type SortState = { key: string; dir: 'asc' | 'desc' } | null;

export function sortHref(base: URLSearchParams | Record<string, string | undefined>, path: string, key: string, current: SortState) {
  const params = new URLSearchParams(base instanceof URLSearchParams ? base : Object.entries(base).filter((e): e is [string, string] => Boolean(e[1])));
  params.set('sort', key);
  params.set('dir', current?.key === key && current.dir === 'asc' ? 'desc' : 'asc');
  params.delete('cursor'); params.delete('page');
  return `${path}?${params.toString()}`;
}

/** A card-wrapped table: sticky header, hover row, name column with a secondary line, cards under 768px. */
export function DataTable<T>({ caption, columns, rows, rowKey, sort, hrefFor, footer, empty }: {
  caption: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => Key; sort?: SortState; hrefFor?: (sortKey: string) => string; footer?: ReactNode; empty?: ReactNode;
}) {
  if (!rows.length && empty) return <>{empty}</>;
  return <div className="ui-table-card">
    <div className="ui-table-scroll">
      <table className="ui-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead><tr>{columns.map(c => {
          const active = sort?.key === c.sort;
          return <th key={c.key} scope="col" className={c.className} data-align={c.align} title={c.title} aria-sort={c.sort && active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
            {c.sort && hrefFor ? <Link prefetch={false} href={hrefFor(c.sort)} className="ui-sort">{c.label}<span aria-hidden="true">{active ? (sort!.dir === 'asc' ? '↑' : '↓') : '↕'}</span></Link> : c.label}
          </th>;
        })}</tr></thead>
        <tbody>{rows.map(row => <tr key={rowKey(row)}>{columns.map(c => <td key={c.key} className={c.className} data-align={c.align} data-label={c.hideLabel ? undefined : c.label}>{c.cell(row)}</td>)}</tr>)}</tbody>
      </table>
    </div>
    {footer}
  </div>;
}

/** The one empty value in every table: «—», with the reason as a tooltip and for screen readers (never «لا بيانات» in one column and «لا مطلوب» in the next). */
export function EmptyCell({ reason }: { reason: string }) {
  return <span className="ui-empty" title={reason}><span aria-hidden="true">—</span><span className="visually-hidden">{reason}</span></span>;
}

/** A name with a quieter second line (email, phone, instructor). */
export function NameCell({ primary, secondary }: { primary: ReactNode; secondary?: ReactNode }) {
  return <div className="ui-name"><strong>{primary}</strong>{secondary && <span>{secondary}</span>}</div>;
}

/** «عرض 1–25 من 312» when the total is known; otherwise «عرض 25 نتيجة». Previous/next are plain links. */
export function ListFooter({ from, shown, total, previousHref, nextHref, moreHref }: { from?: number; shown: number; total?: number; previousHref?: string | null; nextHref?: string | null; moreHref?: string | null }) {
  // A cursor-paged list cannot know its offset, so it passes no `from` and reads «عرض 25 من 312».
  const text = total === undefined || shown === 0 ? `عرض ${formatNumber(shown)} نتيجة`
    : from === undefined ? `عرض ${formatNumber(shown)} من ${formatNumber(total)}` : `عرض ${formatNumber(from)}–${formatNumber(from + shown - 1)} من ${formatNumber(total)}`;
  return <div className="ui-table-footer">
    <span className="num">{text}</span>
    {(previousHref || nextHref || moreHref) && <nav aria-label="التنقل بين الصفحات">
      {previousHref && <Link prefetch={false} className="button secondary compact" href={previousHref}>أول القائمة</Link>}
      {nextHref && <Link prefetch={false} className="button secondary compact" href={nextHref}>التالي</Link>}
      {moreHref && <Link prefetch={false} className="button secondary compact" href={moreHref}>عرض المزيد</Link>}
    </nav>}
  </div>;
}

/** The name link of a row. Its ::after stretches over the whole row, so a click anywhere opens the item; the «فتح» button stays for keyboard and screen readers. */
export function RowLink({ className, ...props }: ComponentProps<typeof Link>) {
  return <Link prefetch={false} className={['ui-row-link', className].filter(Boolean).join(' ')} {...props} />;
}

/** An email, phone or code: always left-to-right, one line, cut with «…» (full value in the tooltip) instead of breaking mid-word. */
export function Ltr({ value }: { value: string }) {
  return <bdi dir="ltr" className="ui-ltr" title={value}>{value}</bdi>;
}
