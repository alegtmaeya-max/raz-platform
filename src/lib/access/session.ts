import 'server-only';
import { serverSupabase } from '@/lib/supabase/server';
import { isDefinitivelyInvalidSession } from './types';
export async function endCurrentSession() {
  const db = await serverSupabase();
  if (!db) return;
  const { data: { user }, error: userError } = await db.auth.getUser();
  if (userError && !isDefinitivelyInvalidSession(userError)) throw new Error('Session status could not be confirmed');
  if (user) {
    const { error } = await db.rpc('revoke_current_session');
    if (error) throw new Error('Session revocation could not be confirmed. Please retry.');
  }
  const { error } = await db.auth.signOut({ scope: 'local' });
  if (error) throw new Error('Sign out could not be completed. Please retry.');
}
