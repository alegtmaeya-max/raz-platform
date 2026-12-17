import 'server-only';
import { supabaseConfig } from '@/lib/config';
import { adminUsersFailure } from './messages';

export type EdgePayload =
  | { action: 'create'; email: string; full_name: string; roles: string[] }
  | { action: 'set_password'; user_id: string }
  | { action: 'set_email'; user_id: string; email: string }
  | { action: 'set_status'; user_id: string; enabled: boolean; reason?: string }
  | { action: 'delete' | 'archive' | 'unarchive'; user_id: string };
export type EdgeResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string; userId?: string };

type Db = { auth: { getSession(): Promise<{ data: { session: { access_token: string } | null } }> } };

/** Calls the admin-users Edge Function with the signed-in administrator's own token. No service key exists here. */
export async function callAdminUsers(db: Db, payload: EdgePayload): Promise<EdgeResult> {
  const config = supabaseConfig();
  if (!config) return { ok: false, error: adminUsersFailure(0, 'not_configured') };
  const { data: { session } } = await db.auth.getSession();
  if (!session?.access_token) return { ok: false, error: adminUsersFailure(401, 'unauthorized') };
  try {
    const response = await fetch(`${config.url}/functions/v1/admin-users`, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}`, apikey: config.key },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (response.ok && body?.ok === true) return { ok: true, data: body };
    return { ok: false, error: adminUsersFailure(response.status, body?.error), userId: typeof body?.user_id === 'string' ? body.user_id : undefined };
  } catch { return { ok: false, error: 'تعذر الاتصال بخدمة إدارة الحسابات. حاول مجددًا.' }; }
}
