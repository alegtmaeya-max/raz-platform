/**
 * Package 13: the response headers every page carries.
 *
 * The Content-Security-Policy is enforced without a nonce (decision 2026-12-21): Next.js inlines its own
 * bootstrap scripts, so script-src keeps 'unsafe-inline'; the gains are that no third-party origin can run
 * script except Cloudflare Turnstile, the page cannot be framed, forms post only to this site, and the
 * browser talks only to this site, the project's Supabase and Turnstile. A nonce CSP is listed for after launch.
 */
const TURNSTILE = 'https://challenges.cloudflare.com';

function supabaseOrigins(supabaseUrl: string | undefined): string[] {
  if (!supabaseUrl) return [];
  try {
    const url = new URL(supabaseUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
    const ws = `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}`;
    return [url.origin, ws];
  } catch {
    return [];
  }
}

export function contentSecurityPolicy({ supabaseUrl, development = false }: { supabaseUrl?: string; development?: boolean }): string {
  const supabase = supabaseOrigins(supabaseUrl);
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    // 'unsafe-eval' only for the development server's hot reload; production builds never get it.
    ['script-src', ["'self'", "'unsafe-inline'", ...(development ? ["'unsafe-eval'"] : []), TURNSTILE]],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'blob:', ...supabase.slice(0, 1)]],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', ["'self'", ...supabase, TURNSTILE, ...(development ? ['ws:'] : [])]],
    ['frame-src', [TURNSTILE]],
    ['worker-src', ["'self'", 'blob:']],
    ['manifest-src', ["'self'"]],
    ['media-src', ["'self'"]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
    ['frame-ancestors', ["'none'"]],
  ];
  // No upgrade-insecure-requests: HSTS already pins this site to https, Supabase is https in production, and
  // the CI stack serves Supabase on http://127.0.0.1 which that directive would break.
  return directives.map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');
}

export const HSTS = 'max-age=63072000; includeSubDomains; preload';

export function securityHeaders({ supabaseUrl, development = false }: { supabaseUrl?: string; development?: boolean }): Array<{ key: string; value: string }> {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy({ supabaseUrl, development }) },
    // HSTS is ignored by browsers on plain http (local development), so it is safe to send always.
    { key: 'Strict-Transport-Security', value: HSTS },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ];
}
