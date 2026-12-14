import type { ReactNode } from 'react';
import { formatNumber } from '@/lib/format/plural';

/** Title with the total beside it and the main action at the other end. */
export function PageHeader({ title, total, description, action, eyebrow }: { title: string; total?: number; description?: ReactNode; action?: ReactNode; eyebrow?: string }) {
  return <header className="ui-page-header">
    <div>
      {eyebrow && <span className="eyebrow">{eyebrow}</span>}
      {/* The total sits beside the heading, not inside it, so the heading's accessible name stays the page title. */}
      <div className="ui-title-row"><h1>{title}</h1>{total !== undefined && <span className="ui-count num"><span aria-hidden="true">{formatNumber(total)}</span><span className="visually-hidden">الإجمالي {formatNumber(total)}</span></span>}</div>
      {description && <p>{description}</p>}
    </div>
    {action && <div className="ui-page-header-action">{action}</div>}
  </header>;
}
