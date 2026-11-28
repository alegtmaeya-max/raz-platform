import { renderNotification } from './notification-templates.ts';
import type { EmailProvider } from './email-provider.ts';

export type ClaimedRow = { id: string; kind: string; payload: Record<string, unknown>; attempts: number; email: string | null; name: string | null };
export type Outcome = { id: string; delivered: boolean; permanent: boolean; error: string | null };

// One claimed batch -> provider calls. Never throws for a single bad row.
export async function dispatch(rows: ClaimedRow[], provider: EmailProvider, siteUrl: string, organization?: string): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const row of rows) {
    if (!row.email) { outcomes.push({ id: row.id, delivered: false, permanent: row.attempts >= 3, error: 'no confirmed email' }); continue; }
    const email = renderNotification(row.kind, row.payload, row.name, siteUrl, organization);
    if (!email) { outcomes.push({ id: row.id, delivered: false, permanent: true, error: 'unknown notification kind' }); continue; }
    const result = await provider.send({ to: row.email, ...email, idempotencyKey: row.id });
    outcomes.push(result.ok ? { id: row.id, delivered: true, permanent: false, error: null } : { id: row.id, delivered: false, permanent: result.permanent, error: result.error });
  }
  return outcomes;
}
