import 'server-only';
import { redirect } from 'next/navigation';
import { serverSupabase } from '@/lib/supabase/server';
import { isDefinitivelyInvalidSession, parseAccessContext, staffAccessDecision, type AccessContext, type StaffRole } from './types';

type Database = NonNullable<Awaited<ReturnType<typeof serverSupabase>>>;
export type AccessResult = { kind: 'session'; db: Database; context: AccessContext }
  | { kind: 'unconfigured' | 'anonymous' | 'unavailable' };

// Never cache this lookup: revocations and role changes apply to the next request.
export async function readAccess(): Promise<AccessResult> {
  const db = await serverSupabase();
  if (!db) return { kind: 'unconfigured' };
  try {
    const { data: { user }, error } = await db.auth.getUser();
    if (error) return { kind: isDefinitivelyInvalidSession(error) ? 'anonymous' : 'unavailable' };
    if (!user) return { kind: 'anonymous' };
    const { data, error: accessError } = await db.rpc('access_context');
    if (accessError) return { kind: 'unavailable' };
    const context = parseAccessContext(data);
    if (!context || context.user_id !== user.id) return { kind: 'unavailable' };
    return { kind: 'session', db, context };
  } catch { return { kind: 'unavailable' }; }
}

export async function requireStaff(role?: StaffRole) {
  const access = await readAccess();
  if (access.kind === 'unavailable') throw new Error('Staff access could not be verified');
  if (access.kind !== 'session') redirect('/staff/access');
  const decision = staffAccessDecision(access.context, role);
  if (decision === 'login') redirect('/staff/access?session=expired');
  if (decision === 'disabled') redirect('/access-denied?reason=disabled');
  if (decision === 'forbidden') redirect('/access-denied');
  if (decision === 'mfa' || decision === 'reauth') redirect('/staff/mfa');
  return access;
}

export async function requireLearner() {
  const access = await readAccess();
  if (access.kind === 'unavailable') throw new Error('Account access could not be verified');
  if (access.kind !== 'session') redirect('/access');
  if (access.context.status === 'disabled') redirect('/access-denied?reason=disabled');
  if (!access.context.session_valid) redirect('/access?session=expired');
  return access;
}
