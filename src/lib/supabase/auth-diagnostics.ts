/**
 * Test-only tracing of Auth refresh and user lookups, enabled only when the disposable CI server sets RAZ_AUTH_DIAG=1.
 * It writes fixed fields (who asked, which page, HTTP status, Auth error code) and never a token, cookie, URL query or body.
 */
type Fetch = typeof fetch;

export const authDiagnosticsEnabled = () => process.env.RAZ_AUTH_DIAG === '1';

export function authDiagnostics(who: 'proxy' | 'server', path: string | null): { global?: { fetch: Fetch } } {
  if (!authDiagnosticsEnabled()) return {};
  const traced: Fetch = async (input, init) => {
    const response = await fetch(input, init);
    try {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const refresh = url.pathname.endsWith('/auth/v1/token') && url.searchParams.get('grant_type') === 'refresh_token';
      const lookup = url.pathname.endsWith('/auth/v1/user');
      if (refresh || (lookup && !response.ok)) {
        let code = '-';
        if (!response.ok) {
          const body = await response.clone().json().catch(() => null) as { error_code?: unknown; error_description?: unknown } | null;
          if (typeof body?.error_code === 'string' && /^[a-z_]{1,64}$/.test(body.error_code)) code = body.error_code;
          // The token endpoint answers with a fixed English phrase instead of a code; map only known phrases.
          else if (typeof body?.error_description === 'string') {
            code = /already used/i.test(body.error_description) ? 'refresh_token_already_used'
              : /not found/i.test(body.error_description) ? 'refresh_token_not_found'
              : /session expired/i.test(body.error_description) ? 'session_expired' : 'other';
          }
        }
        console.error(`AUTHDIAG ${new Date().toISOString()} ${who} path=${path ?? '-'} ${refresh ? 'refresh' : 'user'} status=${response.status} code=${code}`);
      }
    } catch { /* Diagnostics must never change behaviour. */ }
    return response;
  };
  return { global: { fetch: traced } };
}
