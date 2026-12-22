import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { contentSecurityPolicy, securityHeaders } from '../src/lib/security-headers';

const supabaseUrl = 'https://example-project.supabase.co';
const prod = contentSecurityPolicy({ supabaseUrl, production: true });
const directive = (policy: string, name: string) => policy.split('; ').find((part) => part.startsWith(`${name} `) || part === name);

test('production policy locks frames, plugins, base URL, form targets and framing', () => {
  assert.equal(directive(prod, 'default-src'), "default-src 'self'");
  assert.equal(directive(prod, 'object-src'), "object-src 'none'");
  assert.equal(directive(prod, 'base-uri'), "base-uri 'self'");
  assert.equal(directive(prod, 'form-action'), "form-action 'self'");
  assert.equal(directive(prod, 'frame-ancestors'), "frame-ancestors 'none'");
  assert.equal(directive(prod, 'frame-src'), 'frame-src https://challenges.cloudflare.com');
  assert.ok(directive(prod, 'upgrade-insecure-requests'));
});
test('requests and images may reach only this site, our Supabase project and Turnstile', () => {
  assert.equal(directive(prod, 'connect-src'), `connect-src 'self' ${supabaseUrl} https://challenges.cloudflare.com`);
  assert.equal(directive(prod, 'img-src'), `img-src 'self' data: blob: ${supabaseUrl}`);
  assert.equal(directive(prod, 'script-src'), "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com");
  assert.doesNotMatch(prod, /unsafe-eval|\*(?!:)/);
});
test('development adds only what the dev server needs; a local http Supabase never gets upgrade-insecure-requests', () => {
  const dev = contentSecurityPolicy({ supabaseUrl: 'http://127.0.0.1:54321', production: false });
  assert.match(directive(dev, 'script-src') ?? '', /'unsafe-eval'/);
  assert.match(directive(dev, 'connect-src') ?? '', /http:\/\/127\.0\.0\.1:54321/);
  assert.equal(directive(dev, 'upgrade-insecure-requests'), undefined);
  const localProd = contentSecurityPolicy({ supabaseUrl: 'http://127.0.0.1:54321', production: true });
  assert.equal(directive(localProd, 'upgrade-insecure-requests'), undefined);
});
test('a missing or malformed Supabase URL adds no origin and does not throw', () => {
  for (const value of [undefined, '', 'not a url']) {
    const policy = contentSecurityPolicy({ supabaseUrl: value, production: true });
    assert.equal(directive(policy, 'connect-src'), "connect-src 'self' https://challenges.cloudflare.com");
  }
});
test('HSTS is production only and carries no includeSubDomains or preload', () => {
  const header = (production: boolean) => securityHeaders({ supabaseUrl, production }).find((item) => item.key === 'Strict-Transport-Security');
  assert.equal(header(false), undefined);
  assert.equal(header(true)?.value, 'max-age=31536000');
});
test('the config applies these headers to every route and the root error boundary exists', () => {
  const config = fs.readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8');
  assert.match(config, /source: '\/:path\*', headers: securityHeaders\(/);
  assert.ok(fs.existsSync(new URL('../src/app/global-error.tsx', import.meta.url)));
});
