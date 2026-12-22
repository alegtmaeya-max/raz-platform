// Search-engine indexing is off unless the operator turns it on explicitly.
// Set RAZ_INDEXING_ENABLED=true (production only, after launch approval).
export function indexingEnabled(env: Record<string, string | undefined> = process.env) {
  return env.RAZ_INDEXING_ENABLED === 'true';
}

// Absolute public origin used by robots.txt and the sitemap. Null when not configured.
export function siteOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.RAZ_SITE_URL ?? env.NEXT_PUBLIC_SITE_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    return url.origin;
  } catch { return null; }
}

// Pages that must never be indexed even when indexing is on.
export const PRIVATE_PATHS = ['/admin', '/trainer', '/staff', '/access', '/account', '/forgot-password', '/reset-password', '/my-courses', '/enroll', '/help', '/verify', '/api'];
