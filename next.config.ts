import type { NextConfig } from 'next';
import { isPublishableSupabaseKey } from './src/lib/public-supabase-key';

// This auxiliary branch is intentionally pinned to the isolated QA project.
// Only public browser configuration is embedded; no server credential is used.
const qaPreview = process.env.VERCEL_GIT_COMMIT_REF === 'codex/m2-training-management-qa';
const qaPublishableKey = 'sb_publishable_rVUCqT6l80Hdn-W-4oEnpw_xDxcZVd5';
const publishableKey = qaPreview ? qaPublishableKey : process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

// Reject a misplaced server credential before Webpack can inline public env.
if (publishableKey && !isPublishableSupabaseKey(publishableKey)) {
  throw new Error('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be a modern sb_publishable_ key. Server secrets and role JWTs are not accepted.');
}

const config: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: ['terminal.local'],
  env: qaPreview ? {
    NEXT_PUBLIC_SUPABASE_URL: 'https://vnfhcqqadwwusesrqjwi.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: qaPublishableKey,
    NEXT_PUBLIC_PHONE_AUTH_ENABLED: 'false',
  } : undefined,
  images: {
    // Only the public logo needs optimization. Query variants must not create
    // unbounded cache entries for the same local image.
    localPatterns: [{ pathname: '/raz-logo.png', search: '' }],
  },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ] }, ...['/admin/:path*', '/staff/:path*', '/trainer/:path*', '/my-courses/:path*', '/access-denied'].map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }] }))];
  },
};
export default config;
