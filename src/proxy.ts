import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseConfig } from '@/lib/config';
import { authDiagnostics, authDiagnosticsEnabled } from '@/lib/supabase/auth-diagnostics';

export async function proxy(request: NextRequest) {
  const config = supabaseConfig();
  if (!config) return NextResponse.next({ request });
  if (authDiagnosticsEnabled()) {
    request.headers.set('x-raz-path', request.nextUrl.pathname);
    console.error(`AUTHDIAG ${new Date().toISOString()} proxy-hit path=${request.nextUrl.pathname}`);
  }
  let response = NextResponse.next({ request });
  const client = createServerClient(config.url, config.key, {
    ...authDiagnostics('proxy', request.nextUrl.pathname),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (values) => {
        values.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  // Refresh only. Each protected page verifies identity before reading private data.
  await client.auth.getClaims();
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
export const config = { matcher: ['/access', '/account/:path*', '/my-courses/:path*', '/staff/:path*', '/admin/:path*', '/trainer/:path*', '/access-denied', '/enroll/:path*', '/help/:path*',
  // Routes that read the signed-in session on the server: the proxy must refresh it first (see src/lib/supabase/refresh-guard.ts).
  '/api/learner-section', '/certificate-assets/:path*'] };

