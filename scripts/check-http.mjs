import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';

const expectedLogin = process.env.RAZ_HTTP_EXPECT_LOGIN ?? 'form';
assert.ok(['form', 'unconfigured'].includes(expectedLogin), 'RAZ_HTTP_EXPECT_LOGIN must be form or unconfigured');

// Anonymous HTTP integration against the built application. This is not browser
// or provider QA; it creates no accounts, cookies, roles, courses or payments.
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '4180'], { stdio: ['ignore', 'pipe', 'pipe'] });
const exited = once(child, 'exit');
let readyTimer;
try {
  await new Promise((resolve, reject) => {
    readyTimer = setTimeout(() => reject(new Error('HTTP test server did not become ready')), 15000);
    child.stdout.on('data', (data) => { if (data.toString().includes('Ready')) { clearTimeout(readyTimer); resolve(); } });
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`HTTP test server exited with ${code}`)));
  });
  const cases = [
    ['/', 200, null], ['/courses', 200, null], ['/courses?delivery=online&month=2099-03&price=free&sort=newest&page=2', 200, null], ['/courses?delivery=bad&month=x&price=y&sort=z&page=-1', 200, null], ['/staff/access', 200, null], ['/admin', 307, '/staff/access'],
    ['/admin/accounts', 307, '/staff/access'], ['/admin/roles', 307, '/staff/access'], ['/admin/users', 307, '/staff/access'], ['/admin/users/new', 307, '/staff/access'],
    ['/admin/users/export', 401, null], ['/account/password', 307, '/access'], ['/account', 307, '/access?next=%2Faccount'], ['/admin/training/trainers', 307, '/staff/access'], ['/admin/reports', 307, '/staff/access'], ['/admin/settings', 307, '/staff/access'], ['/admin/audit', 307, '/staff/access'],
    ['/admin/security', 307, '/staff/access'],
    ['/admin/training', 307, '/staff/access'], ['/admin/training/courses', 307, '/staff/access'],
    ['/admin/training/courses/new', 307, '/staff/access'],
    ['/admin/training/offerings/00000000-0000-4000-8000-000000000099', 307, '/staff/access'],
    ['/trainer', 307, '/staff/access'], ['/trainer/offerings/00000000-0000-4000-8000-000000000099', 307, '/staff/access'],
    ['/my-courses/00000000-0000-4000-8000-000000000099', 307, '/access'], ['/staff/mfa', 404, null],
    ['/my-courses', 307, '/access'], ['/access-denied', 200, null], ['/not-a-real-page', 404, null],
  ];
  const documentPages = new Set(['/', '/courses', '/staff/access', '/access-denied']);
  for (const [path, expectedStatus, location] of cases) {
    const response = await fetch(`http://127.0.0.1:4180${path}`, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    const body = await response.text();
    if (location && response.status === 200) {
      // Next.js streaming redirects use a meta refresh once headers were sent.
      const meta = body.match(/<meta[^>]*id="__next-page-redirect"[^>]*>/)?.[0] ?? '';
      assert.ok(meta.includes(`url=${location}"`), `${path}: missing safe streamed redirect`);
    } else {
      assert.equal(response.status, expectedStatus, path);
      if (location) assert.equal(response.headers.get('location'), location, path);
    }
    if (location) assert.doesNotMatch(body, /معرف الحساب:|أحدث 100 إجراء|تعديل الصلاحيات|إنشاء تصنيف|إضافة دفعة|سبب الإجراء/, `${path}: private page content`);
    if (documentPages.has(path)) {
      const policy = response.headers.get('content-security-policy') ?? '';
      assert.match(policy, /frame-ancestors 'none'/, `${path}: CSP frame-ancestors`);
      assert.match(policy, /object-src 'none'/, `${path}: CSP object-src`);
      assert.match(body, /<html[^>]*lang="ar"[^>]*dir="rtl"/i, `${path}: Arabic RTL document`);
      assert.match(body, /<meta[^>]*name="viewport"[^>]*content="width=device-width, initial-scale=1"/i, `${path}: responsive viewport`);
      assert.match(body, /<a[^>]*href="#main"[^>]*class="skip-link"[^>]*>تجاوز إلى المحتوى<\/a>/i, `${path}: skip link`);
      assert.match(body, /<main[^>]*id="main"/i, `${path}: main landmark target`);
      assert.equal((body.match(/<h1(?:\s|>)/gi) ?? []).length, 1, `${path}: one page heading`);
      // Package 13: the security headers reach real responses, not just the config.
      assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'.*frame-ancestors 'none'/, `${path}: CSP`);
      assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000', `${path}: HSTS`);
      assert.equal(response.headers.get('x-frame-options'), 'DENY', `${path}: X-Frame-Options`);
      assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin', `${path}: Referrer-Policy`);
    }
    if (path.startsWith('/admin') || path.startsWith('/staff') || path.startsWith('/trainer') || path.startsWith('/my-courses')) {
      assert.match(response.headers.get('cache-control') ?? '', /no-store/, `${path}: private cache`);
    }
    if (path === '/staff/access') {
      assert.match(body, /دخول الموظفين/); assert.match(body, /dir="rtl"/);
      if (expectedLogin === 'unconfigured') {
        assert.match(body, /دخول فريق العمل غير متاح حاليًا/);
        assert.doesNotMatch(body, /<input[^>]*type="password"/i, 'Unconfigured login must not accept credentials');
      } else {
        assert.match(body, /البريد الإلكتروني للعمل/);
        assert.match(body, /autocomplete="current-password"/i);
      }
    }
    console.log(`PASS ${path}: ${response.status}${location ? ` -> ${location}` : ''}`);
  }
  for (const path of ['/raz-logo.png', '/fonts/arabic-400.woff']) {
    const response = await fetch(`http://127.0.0.1:4180${path}`, { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200, path);
    assert.ok((await response.arrayBuffer()).byteLength > 0, path);
    console.log(`PASS asset ${path}`);
  }
  // Exercise the optimizer boundary through HTTP, not just its config shape.
  for (const [source, expectedStatus] of [
    ['/raz-logo.png', 200],
    ['/raz-logo.png?cache-variant=1', 400],
    ['/fonts/arabic-400.woff', 400],
    ['https://example.com/raz-logo.png', 400],
  ]) {
    const query = new URLSearchParams({ url: source, w: '128', q: '75' });
    const response = await fetch(`http://127.0.0.1:4180/_next/image?${query}`, { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, expectedStatus, `image source ${source}`);
    if (expectedStatus === 200) {
      assert.match(response.headers.get('content-type') ?? '', /^image\//);
      assert.ok((await response.arrayBuffer()).byteLength > 0, 'optimized logo is not empty');
    } else {
      assert.match(await response.text(), /not allowed/i, `image source ${source}: rejected before fetching`);
    }
    console.log(`PASS image boundary ${source}: ${response.status}`);
  }
} finally {
  clearTimeout(readyTimer);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  await exited;
}
