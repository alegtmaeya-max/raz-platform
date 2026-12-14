import type { ReactNode } from 'react';

export type BadgeTone = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

/** A status chip: tinted background, dark text and always a word, so colour is never the only signal. */
export function Badge({ tone = 'info', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={tone === 'info' ? 'badge' : `badge ${tone}`}>{children}</span>;
}
