import 'server-only';
import { cookies, headers } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { supabaseConfig } from '@/lib/config';
import { authDiagnostics, authDiagnosticsEnabled } from './auth-diagnostics';

export async function serverSupabase() {
  const config = supabaseConfig();
  if (!config) return null;
  const jar = await cookies();
  const path = authDiagnosticsEnabled() ? (await headers()).get('x-raz-path') : null;
  return createServerClient(config.url, config.key, {
    ...authDiagnostics('server', path),
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (values) => {
        try { values.forEach(({ name, value, options }) => jar.set(name, value, options)); }
        catch { /* Server Components are read-only; proxy refreshes session cookies. */ }
      },
    },
  });
}
