import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { serverSupabase } from '@/lib/supabase/server';
import { isDefinitivelyInvalidSession, parseAccessContext, staffAccessDecision, type AccessContext, type StaffRole } from './types';
import type { Permission } from './permissions';

type Database = NonNullable<Awaited<ReturnType<typeof serverSupabase>>>;
export type AccessResult = { kind: 'session'; db: Database; context: AccessContext }
  | { kind: 'unconfigured' | 'anonymous' | 'unavailable' };

function unavailable(stage: 'auth' | 'context' | 'contract' | 'transport', error?: { code?: unknown; status?: unknown }): AccessResult {
  const code = typeof error?.code === 'string' && /^[a-zA-Z0-9_]{1,64}$/.test(error.code) ? error.code : 'unknown';
  const status = typeof error?.status === 'number' && Number.isInteger(error.status)
    && error.status >= 100 && error.status <= 599 ? error.status : 0;
  console.error('access_lookup_unavailable', { stage, code, status });
  return { kind: 'unavailable' };
}

/** Everything except this page and signing out is refused while an administrator-set password is pending. */
export const PASSWORD_CHANGE_PATH = '/account/password';

/**
 * Who is calling, as the database sees it. The layout, the page, its data loaders and its panels all ask, so React's cache()
 * answers one server render with a single lookup. Nothing is kept between requests or visitors, and server actions and
 * route handlers still look up on every call.
 */
export const readAccess = cache(async (): Promise<AccessResult> => {
  const db = await serverSupabase();
  if (!db) return { kind: 'unconfigured' };
  try {
    const { data: { user }, error } = await db.auth.getUser();
    if (error) return isDefinitivelyInvalidSession(error) ? { kind: 'anonymous' } : unavailable('auth', error);
    if (!user) return { kind: 'anonymous' };
    const { data, error: accessError } = await db.rpc('access_context');
    if (accessError) return unavailable('context', accessError);
    const context = parseAccessContext(data);
    if (!context || context.user_id !== user.id) return unavailable('contract');
    return { kind: 'session', db, context };
  } catch { return unavailable('transport'); }
});

/** `requirement` is a permission key (preferred) or a legacy role name; a system administrator passes both. */
export async function requireStaff(requirement?: StaffRole | Permission) {
  const access = await readAccess();
  if (access.kind === 'unavailable') throw new Error('Staff access could not be verified');
  if (access.kind !== 'session') redirect('/staff/access');
  if (access.context.must_change_password) redirect(PASSWORD_CHANGE_PATH);
  const decision = staffAccessDecision(access.context, requirement);
  if (decision === 'login') redirect('/staff/access?session=expired');
  if (decision === 'disabled') redirect('/access-denied?reason=disabled&portal=staff');
  if (decision === 'forbidden') redirect('/access-denied?portal=staff');
  if (decision === 'mfa' || decision === 'reauth') redirect('/staff/access');
  return access;
}

export async function requireLearner(next?: string) {
  const access = await readAccess();
  if (access.kind === 'unavailable') throw new Error('Account access could not be verified');
  // Keep the learner's destination (for example a chosen offering) through sign-in.
  if (access.kind !== 'session') redirect(next ? `/access?next=${encodeURIComponent(next)}` : '/access');
  if (access.context.status !== 'active') redirect('/access-denied?reason=disabled&portal=learner');
  if (access.context.must_change_password) redirect(PASSWORD_CHANGE_PATH);
  if (!access.context.session_valid) redirect('/access?session=expired');
  return access;
}
