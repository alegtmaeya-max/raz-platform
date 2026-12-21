import type { ReactNode } from 'react';

/**
 * A report's explanation (package 11هـ): one short line above the table, and the full rules folded under «كيف تُحسب الأرقام؟».
 * It keeps a clear gap below it, so the text never sits against the table.
 */
export function ReportNote({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return <div className="ui-report-note">
    <p>{summary}</p>
    <details><summary>كيف تُحسب الأرقام؟</summary><div className="ui-report-note-body">{children}</div></details>
  </div>;
}
