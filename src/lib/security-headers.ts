/**
 * Security headers shared by next.config.ts and the tests.
 *
 * Scripts keep 'unsafe-inline' on purpose: a per-request nonce would force every page to render
 * dynamically, which would block caching the public pages. Everything else is locked down: no plugins,
 * no foreign frames, no foreign form targets, no foreign base URL, and requests only to this site,
 * our Supabase project and Cloudflare Turnstile (the sign-in captcha).
 */
const TURNSTILE = 'https://challenges.cloudflare.com';

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try { return new URL(value).origin; } catch { return null; }
}

export function contentSecurityPolicy({ supabaseUrl, production }: { supabaseUrl?: string; production: boolean }): string {
  const supabase = originOf(supabaseUrl);
  const withSupabase = (...base: string[]) => (supabase ? [...base, supabase] : base).join(' ');
  const directives = [
    ["default-src", "'self'"],
    // 'unsafe-eval' is only for the development server (React refresh).
    ["script-src", ["'self'", "'unsafe-inline'", ...(production ? [] : ["'unsafe-eval'"]), TURNSTILE].join(' ')],
    ["style-src", "'self' 'unsafe-inline'"],
    ["img-src", withSupabase("'self'", 'data:', 'blob:')],
    ["font-src", "'self' data:"],
    ["connect-src", [withSupabase("'self'"), TURNSTILE, ...(production ? [] : ['ws://localhost:*', 'ws://127.0.0.1:*'])].join(' ')],
    ["frame-src", TURNSTILE],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
    ...(production && supabase?.startsWith('https:') ? [['upgrade-insecure-requests', '']] : []),
  ];
  return directives.map(([name, value]) => (value ? `${name} ${value}` : name)).join('; ');
}

export function securityHeaders({ supabaseUrl, production }: { supabaseUrl?: string; production: boolean }) {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy({ supabaseUrl, production }) },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    // Production only, no includeSubDomains/preload: those are a long commitment for the owner's chosen domain.
    ...(production ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
  ];
}
