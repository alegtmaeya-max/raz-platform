import type { NextConfig } from 'next';
import { assertSafeDeploymentTarget } from './src/lib/deployment-target';
import { isPublishableSupabaseKey } from './src/lib/public-supabase-key';
import { securityHeaders } from './src/lib/security-headers';

assertSafeDeploymentTarget({
  commitRef: process.env.VERCEL_GIT_COMMIT_REF,
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
});

// Reject a misplaced server credential before Webpack can inline public env.
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (publishableKey && !isPublishableSupabaseKey(publishableKey)) {
  throw new Error('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be a modern sb_publishable_ key. Server secrets and role JWTs are not accepted.');
}

const config: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: ['terminal.local'],
  // The course cover upload (at most 2 MB) travels as a form field; the default 1 MB would refuse it. The action re-checks the size.
  experimental: { serverActions: { bodySizeLimit: '3mb' } },
  // The PDF routes read the embedded fonts and the logo from disk; list them so the serverless bundle ships them.
  outputFileTracingIncludes: Object.fromEntries(['/my-courses/certificates/*/pdf', '/admin/certificates/*/pdf', '/admin/certificates/pdf']
    .map((route) => [route, ['./src/lib/product/pdf-fonts/**/*', './public/raz-logo.png']])),
  images: {
    // Only the public logo needs optimization. Query variants must not create
    // unbounded cache entries for the same local image.
    localPatterns: [{ pathname: '/raz-logo.png', search: '' }],
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders({ supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, production: process.env.NODE_ENV === 'production' }) }, ...['/admin/:path*', '/staff/:path*', '/trainer/:path*', '/my-courses/:path*', '/access-denied', '/enroll/:path*', '/help/:path*', '/verify'].map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }] }))];
  },
};
export default config;

