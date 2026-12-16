// Request handling for the admin-users Edge Function, kept free of Deno-only APIs so Node tests can run it.
// The service role exists only inside the Edge runtime (deps.admin). Every action first asks the database,
// with the CALLER's own JWT, whether this caller may do it; the database also audits and enforces the protections
// (last administrator, no self-service, no escalation). Passwords are returned to the caller once and never logged.

type DbError = { code?: string; message?: string } | null;
export interface AdminUsersDeps {
  caller: { rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: DbError }> };
  admin: {
    createUser(attributes: Record<string, unknown>): Promise<{ data: { user: { id: string } | null }; error: { code?: string; status?: number } | null }>;
    updateUserById(id: string, attributes: Record<string, unknown>): Promise<{ error: { code?: string; status?: number } | null }>;
    deleteUser(id: string): Promise<{ error: { code?: string; status?: number } | null }>;
  };
  random(length: number): Uint8Array;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ROLE = /^[a-z][a-z0-9_]{2,40}$/;
// No look-alike characters (0/O, 1/l/I) because the administrator reads this out or copies it by hand.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';

function pick(alphabet: string, random: (length: number) => Uint8Array) {
  // Rejection sampling: no modulo bias.
  const limit = 256 - (256 % alphabet.length);
  for (;;) {
    for (const byte of random(16)) if (byte < limit) return alphabet[byte % alphabet.length];
  }
}

/** 12 characters in three groups, always with letters and digits: Kp7m-Qx4t-Rb9n. */
export function generateTemporaryPassword(random: (length: number) => Uint8Array): string {
  const chars: string[] = [];
  while (chars.length < 12) chars.push(pick(LETTERS + DIGITS, random));
  if (!chars.some((c) => DIGITS.includes(c))) chars[Math.floor(chars.length / 2)] = pick(DIGITS, random);
  if (!chars.some((c) => LETTERS.includes(c))) chars[0] = pick(LETTERS, random);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8).join('')}`;
}

const STATUS: Record<string, number> = { '42501': 403, '22023': 400, '23505': 409, '23514': 409, PT429: 429 };
function fail(status: number, error: string) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}
function dbFailure(error: NonNullable<DbError>) {
  const code = typeof error.code === 'string' ? error.code : '';
  // Only the SQLSTATE and a short fixed token leave this function; database messages can name records.
  return fail(STATUS[code] ?? 502, STATUS[code] ? `db_${code}` : 'db_unavailable');
}
function ok(body: Record<string, unknown>) {
  return Response.json({ ok: true, ...body }, { headers: { 'Cache-Control': 'no-store' } });
}
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max ? value : null;

export async function handleAdminUsers(request: Request, deps: AdminUsersDeps): Promise<Response> {
  if (request.method !== 'POST') return fail(405, 'method_not_allowed');
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) return fail(415, 'unsupported_media_type');
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return fail(413, 'too_large');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail(400, 'invalid_request');
    body = parsed as Record<string, unknown>;
  } catch { return fail(400, 'invalid_request'); }

  const action = body.action;
  if (action === 'create') {
    const email = text(body.email, 254), name = text(body.full_name, 200);
    const roles = Array.isArray(body.roles) && body.roles.length <= 10 && body.roles.every((r) => typeof r === 'string' && ROLE.test(r)) ? body.roles as string[] : null;
    if (!email || !name || !roles) return fail(400, 'invalid_request');
    const checked = await deps.caller.rpc('admin_users_check_create', { account_email: email, full_name: name, role_names: roles });
    if (checked.error) return dbFailure(checked.error);
    const cleanEmail = (checked.data as { email?: string } | null)?.email;
    if (!cleanEmail) return fail(502, 'db_unavailable');
    const password = generateTemporaryPassword(deps.random);
    const created = await deps.admin.createUser({
      email: cleanEmail, password, email_confirm: true,
      user_metadata: { full_name: name.trim() }, app_metadata: { raz_temp_password: 'true' },
    });
    if (created.error || !created.data.user) return fail(created.error?.code === 'email_exists' ? 409 : 502, created.error?.code === 'email_exists' ? 'db_23505' : 'auth_failed');
    const userId = created.data.user.id;
    const finished = await deps.caller.rpc('admin_users_finish_create', { new_user: userId, full_name: name, role_names: roles });
    // The account exists and is locked behind its temporary password; the password is withheld because roles are not in place.
    if (finished.error) return Response.json({ error: 'finish_failed', user_id: userId, reason: /^[0-9A-Z]{5}$/.test(String(finished.error.code)) ? finished.error.code : 'unknown' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
    return ok({ user_id: userId, email: cleanEmail, temporary_password: password });
  }

  const target = text(body.user_id, 36);
  if (!target || !UUID.test(target)) return fail(400, 'invalid_request');

  if (action === 'set_password') {
    const prepared = await deps.caller.rpc('admin_users_prepare_password', { target });
    if (prepared.error) return dbFailure(prepared.error);
    const password = generateTemporaryPassword(deps.random);
    const updated = await deps.admin.updateUserById(target, { password });
    // The account stays locked (it must choose a new password); nothing is returned.
    if (updated.error) return fail(502, 'auth_failed');
    return ok({ user_id: target, temporary_password: password });
  }

  if (action === 'set_email') {
    const email = text(body.email, 254);
    if (!email) return fail(400, 'invalid_request');
    const checked = await deps.caller.rpc('admin_users_check_email', { target, new_email: email });
    if (checked.error) return dbFailure(checked.error);
    const cleanEmail = (checked.data as { email?: string } | null)?.email;
    if (!cleanEmail) return fail(502, 'db_unavailable');
    const updated = await deps.admin.updateUserById(target, { email: cleanEmail, email_confirm: true });
    if (updated.error) return fail(updated.error.code === 'email_exists' ? 409 : 502, updated.error.code === 'email_exists' ? 'db_23505' : 'auth_failed');
    const finished = await deps.caller.rpc('admin_users_finish_email', { target, new_email: cleanEmail });
    if (finished.error) return dbFailure(finished.error);
    return ok({ user_id: target, email: cleanEmail });
  }

  if (action === 'set_status') {
    const reason = text(body.reason, 500) || null;
    if (typeof body.enabled !== 'boolean') return fail(400, 'invalid_request');
    const checked = await deps.caller.rpc('admin_users_check_status', { target, enabled: body.enabled });
    if (checked.error) return dbFailure(checked.error);
    if (body.enabled) {
      // Lift the Auth ban first: if the database step then fails, the account stays disabled there and still cannot act.
      const lifted = await deps.admin.updateUserById(target, { ban_duration: 'none' });
      if (lifted.error) return fail(502, 'auth_failed');
      const changed = await deps.caller.rpc('admin_set_account_status', { target_user_id: target, enabled: true, reason });
      if (changed.error) return dbFailure(changed.error);
    } else {
      const changed = await deps.caller.rpc('admin_set_account_status', { target_user_id: target, enabled: false, reason });
      if (changed.error) return dbFailure(changed.error);
      // Sessions are already ended in the database; the ban stops new sign-ins at Auth.
      const banned = await deps.admin.updateUserById(target, { ban_duration: '876000h' });
      if (banned.error) return fail(502, 'ban_failed');
    }
    return ok({ user_id: target, enabled: body.enabled });
  }

  // Archive keeps everything and only stops the account: it is the answer for any account that has history.
  if (action === 'archive' || action === 'unarchive') {
    const reason = text(body.reason, 500) || null;
    if (action === 'archive') {
      const changed = await deps.caller.rpc('admin_user_archive', { target, reason });
      if (changed.error) return dbFailure(changed.error);
      // The database already refuses every sign-in and ended the sessions; the ban stops new sign-ins at Auth.
      const banned = await deps.admin.updateUserById(target, { ban_duration: '876000h' });
      if (banned.error) return fail(502, 'ban_failed');
      return ok({ user_id: target, archived: true });
    }
    const changed = await deps.caller.rpc('admin_user_unarchive', { target, reason });
    if (changed.error) return dbFailure(changed.error);
    const lifted = await deps.admin.updateUserById(target, { ban_duration: 'none' });
    // The account is active in the database but still banned at Auth: repeating the request lifts the ban.
    if (lifted.error) return fail(502, 'unban_failed');
    return ok({ user_id: target, archived: false });
  }

  // Delete is for an account that never did anything. Order: the database approves and disables it (nothing can act from here on),
  // Auth bans it, one transaction removes its data, and only then is the Auth user removed. A failure leaves the account disabled
  // and banned, never half-visible; repeating the request resumes at the first step that is not done yet.
  if (action === 'delete') {
    const reason = text(body.reason, 500) || null;
    const prepared = await deps.caller.rpc('admin_user_delete_prepare', { target, reason });
    if (prepared.error) return dbFailure(prepared.error);
    const state = (prepared.data as { state?: string } | null)?.state;
    if (state !== 'prepared' && state !== 'data_removed') return fail(502, 'db_unavailable');
    if (state === 'prepared') {
      const banned = await deps.admin.updateUserById(target, { ban_duration: '876000h' });
      if (banned.error) return fail(502, 'ban_failed');
      const removed = await deps.caller.rpc('admin_user_delete_data', { target, reason });
      if (removed.error) return dbFailure(removed.error);
    }
    const deleted = await deps.admin.deleteUser(target);
    // «Not found» means an earlier attempt already removed it.
    if (deleted.error && deleted.error.status !== 404 && deleted.error.code !== 'user_not_found') return fail(502, 'auth_delete_failed');
    return ok({ user_id: target, deleted: true });
  }

  return fail(400, 'invalid_request');
}
