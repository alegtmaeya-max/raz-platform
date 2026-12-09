import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { supabaseConfig } from '@/lib/config';

/**
 * A client with no session, for lookups that are public by design (the certificate check). It never reads, refreshes or writes the
 * visitor's cookies, so a signed-in staff member opening such a page cannot disturb their own session.
 */
export function anonymousSupabase() {
  const config = supabaseConfig();
  if (!config) return null;
  return createServerClient(config.url, config.key, { cookies: { getAll: () => [], setAll: () => {} } });
}
