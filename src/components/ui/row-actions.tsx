import type { ReactNode } from 'react';

/** Row actions: up to two ghost buttons in the last column; anything more goes behind a «⋯» menu (no JS needed). */
export function RowActions({ children, more }: { children?: ReactNode; more?: ReactNode }) {
  return <div className="ui-row-actions">
    {children}
    {more && <details className="ui-row-more"><summary aria-label="المزيد من الإجراءات"><span aria-hidden="true">⋯</span></summary><div className="ui-row-more-menu">{more}</div></details>}
  </div>;
}
