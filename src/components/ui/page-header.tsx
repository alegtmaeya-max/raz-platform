import type { ReactNode } from 'react';
import { formatNumber } from '@/lib/format/plural';

/** Title with the total beside it and the main action at the other end. */
export function PageHeader({ title, total, description, action, eyebrow }: { title: string; total?: number; description?: ReactNode; action?: ReactNode; eyebrow?: string }) {
  return <header className="ui-page-header">
    <div>
      {eyebrow && <span className="eyebrow">{eyebrow}</span>}
      <h1>{title}{total !== undefined && <span className="ui-count num" aria-label={`الإجمالي ${formatNumber(total)}`}>{formatNumber(total)}</span>}</h1>
      {description && <p>{description}</p>}
    </div>
    {action && <div className="ui-page-header-action">{action}</div>}
  </header>;
}
