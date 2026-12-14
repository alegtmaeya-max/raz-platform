import type { ReactNode } from 'react';

/** One sentence and, when there is a next step, one button. */
export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return <div className="empty ui-empty"><p>{text}</p>{action}</div>;
}
