// Package 13 (security review): server guards, redirects, CSV formulas and response headers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { csvCell as adminCsvCell } from '../src/lib/admin-users/input';
import { csvCell } from '../src/lib/product/report';
import { safeLearnerNext } from '../src/lib/safe-next';
import { contentSecurityPolicy, securityHeaders } from '../src/lib/security-headers';

const ROOT = new URL('..', import.meta.url).pathname;
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
const SOURCES = walk(join(ROOT, 'src')).filter((path) => /\.(ts|tsx)$/.test(path));
const read = (path: string) => readFileSync(path, 'utf8');

// A server entry point is guarded when it checks the session itself or hands over to a helper that does.
const GUARDS = /\b(requireStaff|requireLearner|readAccess)\(/;
const GUARDED_HELPERS = /\b(exportRoster|exportResults)\(/;
// Files that need no account by design, with the reason.
const OPEN_BY_DESIGN: Record<string, string> = {
  'src/app/my-courses/sign-out.ts': 'ends the caller\'s own session only',
};

test('every route handler and server action checks the session on the server (or delegates to a guarded helper)', () => {
  const entries = SOURCES.filter((path) => path.endsWith('/route.ts') || /^\s*['"]use server['"]/.test(read(path)));
  assert.ok(entries.length >= 35, `found ${entries.length} server entry points`);
  const unguarded = entries.map((path) => relative(ROOT, path))
    .filter((path) => !OPEN_BY_DESIGN[path] && !GUARDS.test(read(join(ROOT, path))) && !GUARDED_HELPERS.test(read(join(ROOT, path))));
  assert.deepEqual(unguarded, []);
  for (const helper of ['src/lib/product/roster-route.ts', 'src/lib/product/export-route.ts']) assert.match(read(join(ROOT, helper)), /requireStaff\(/, helper);
});

test('no server secret is reachable from application code', () => {
  for (const path of SOURCES) {
    const text = read(path);
    assert.doesNotMatch(text, /service_role|SERVICE_ROLE|sb_secret_|SUPABASE_SECRET/, relative(ROOT, path));
    // Only NEXT_PUBLIC_* and the documented server flags are read from the environment.
    for (const [, name] of text.matchAll(/process\.env\.([A-Z0-9_]+)/g)) {
      assert.ok(/^NEXT_PUBLIC_/.test(name) || ['NODE_ENV', 'RAZ_AUTH_DIAG', 'RAZ_PRODUCT_MODULES_ENABLED', 'RAZ_INDEXING_ENABLED', 'RAZ_SITE_URL', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF', 'VERCEL_URL'].includes(name),
        `${relative(ROOT, path)} reads ${name}`);
    }
  }
});

test('the sign-in next parameter accepts only same-origin learner paths', () => {
  for (const bad of ['//evil.example', '/\\evil.example', '/%2F%2Fevil.example', 'https://evil.example', 'http:evil', '/my-courses//evil', '\\\\evil', '/my-courses\\..\\admin', ' /my-courses', '/my-courses#x', '/admin/users']) {
    assert.equal(safeLearnerNext(bad), '/my-courses', JSON.stringify(bad));
  }
  assert.equal(safeLearnerNext('/enroll/00000000-0000-4000-8000-000000000001'), '/enroll/00000000-0000-4000-8000-000000000001');
});

test('CSV cells never start a spreadsheet formula (= + - @, also after spaces or control characters)', () => {
  for (const cell of [csvCell, adminCsvCell]) {
    for (const value of ['=1+1', '+1', '-1', '@SUM(A1)', ' =cmd', '\t=1', '\r=1', '\u0001=1']) {
      const out = cell(value).replace(/^"/, '');
      assert.ok(out.startsWith("'"), `${cell === csvCell ? 'report' : 'admin'} csvCell(${JSON.stringify(value)}) = ${out}`);
    }
    assert.equal(cell('أحمد').replace(/"/g, ''), 'أحمد');
  }
});

test('security headers: enforced CSP (no framing, no plugins, self forms), HSTS, and only Supabase and Turnstile as outside origins', () => {
  const headers = Object.fromEntries(securityHeaders({ supabaseUrl: 'https://abc.supabase.co' }).map(({ key, value }) => [key, value]));
  assert.equal(headers['Strict-Transport-Security'], 'max-age=63072000; includeSubDomains; preload');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  const csp = headers['Content-Security-Policy'];
  const directive = (name: string) => csp.split('; ').find((part) => part.startsWith(`${name} `))?.slice(name.length + 1).split(' ') ?? [];
  assert.deepEqual(directive('default-src'), ["'self'"]);
  assert.deepEqual(directive('frame-ancestors'), ["'none'"]);
  assert.deepEqual(directive('object-src'), ["'none'"]);
  assert.deepEqual(directive('base-uri'), ["'self'"]);
  assert.deepEqual(directive('form-action'), ["'self'"]);
  assert.deepEqual(directive('connect-src'), ["'self'", 'https://abc.supabase.co', 'wss://abc.supabase.co', 'https://challenges.cloudflare.com']);
  assert.deepEqual(directive('script-src'), ["'self'", "'unsafe-inline'", 'https://challenges.cloudflare.com']);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.match(contentSecurityPolicy({ supabaseUrl: 'http://127.0.0.1:54321', development: true }), /connect-src 'self' http:\/\/127\.0\.0\.1:54321 ws:\/\/127\.0\.0\.1:54321/);
  assert.doesNotMatch(contentSecurityPolicy({ supabaseUrl: 'javascript:alert(1)' }), /javascript/);
  // next.config.ts sends them on every path.
  assert.match(read(join(ROOT, 'next.config.ts')), /source: '\/:path\*', headers \}/);
});
