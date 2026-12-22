// Imported only by the guarded disposable Auth runner; never targets a deployment.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer as httpsServer } from 'node:https';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { setTimeout as pause } from 'node:timers/promises';
import { createServerClient } from '@supabase/ssr';
import { checkTrainingBrowser } from './check-training-browser.mjs';

export async function checkHttpLoad({ apiOrigin, publicKey, sessions, browserSessions, sql }) {
  if (process.env.GITHUB_ACTIONS !== 'true' || !['http://127.0.0.1:54321', 'http://localhost:54321'].includes(apiOrigin)
    || !publicKey.startsWith('sb_publishable_')) throw new Error('Disposable HTTP load guard rejected');
  const appOrigin = 'http://127.0.0.1:3000';
  // No production targets, personal identities, notifications or writes through UI.
  await sql(`insert into public.courses(id,slug,title,summary,outcomes,audience,category_id,status)
    select ('10000000-0000-4000-9000-'||lpad(i::text,12,'0'))::uuid,'load-course-'||i,'HTTP fixture course '||i,
      'Synthetic HTTP load fixture',array['Synthetic outcome'],'Synthetic audience',
      (select id from private.training_categories order by id limit 1),'published' from generate_series(1,100) i;
    insert into public.offerings(id,course_id,starts_at,ends_at,delivery_mode,price_halalas,capacity,status,completion_requirements)
    select ('20000000-0000-4000-9000-'||lpad(i::text,12,'0'))::uuid,
      ('10000000-0000-4000-9000-'||lpad(((i-1)/2+1)::text,12,'0'))::uuid,
      '2099-01-01 09:00Z'::timestamptz+i*interval '1 day','2099-01-01 13:00Z'::timestamptz+i*interval '1 day',
      'online',10000,20,'published','Synthetic completion requirements' from generate_series(1,200) i;
    select private.training_terms_snapshot(id) from public.offerings where id::text like '20000000-0000-4000-9000-%';
    insert into private.training_sessions(offering_id,title,starts_at,ends_at)
    select o.id,'Synthetic session '||i,o.starts_at+(i-1)*interval '1 hour',o.starts_at+i*interval '1 hour'
      from public.offerings o cross join generate_series(1,4) i where o.id::text like '20000000-0000-4000-9000-%';
    analyze;`);
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/SUPABASE|DATABASE|PASSWORD|TOKEN|SECRET|TURNSTILE|PHONE_AUTH/i.test(key)));
  // The app requires HTTPS even in this fixture. Give it a local TLS endpoint
  // with an explicit one-day test CA; never disable certificate validation or
  // relax the application's production URL checks for an integration test.
  const certificateDirectory = await mkdtemp(join(tmpdir(), 'raz-http-tls-'));
  const certificate = join(certificateDirectory, 'ca.pem');
  const privateKey = join(certificateDirectory, 'key.pem');
  await promisify(execFile)('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=RAZ disposable CI only', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
    '-keyout', privateKey, '-out', certificate], { timeout: 15000, env: clean });
  const gateway = httpsServer({ key: await readFile(privateKey), cert: await readFile(certificate) }, (incoming, outgoing) => {
    const target = new URL(incoming.url ?? '/', apiOrigin);
    if (target.origin !== apiOrigin) { outgoing.writeHead(400).end(); return; }
    const upstream = httpRequest(target, { method: incoming.method, headers: { ...incoming.headers, host: target.host } }, reply => {
      outgoing.writeHead(reply.statusCode ?? 502, reply.headers); reply.pipe(outgoing);
    });
    upstream.setTimeout(10000, () => upstream.destroy());
    upstream.on('error', () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); });
    incoming.on('error', () => upstream.destroy()); incoming.pipe(upstream);
  });
  gateway.listen(54421, '127.0.0.1');
  await once(gateway, 'listening');
  const env = { ...clean, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
    NODE_EXTRA_CA_CERTS: certificate, NEXT_PUBLIC_SUPABASE_URL: 'https://127.0.0.1:54421', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publicKey };
  async function command(args) {
    const child = spawn(process.execPath, args, { env, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), 300000);
    try { const [code] = await once(child, 'exit'); if (code !== 0) throw new Error('Disposable HTTP build failed'); }
    finally { clearTimeout(timer); }
  }
  try { await command(['node_modules/next/dist/bin/next', 'build', '--webpack']); }
  catch (error) {
    gateway.closeAllConnections(); gateway.close(); await rm(certificateDirectory, { recursive: true, force: true }); throw error;
  }
  // The server's own output used to be discarded. Keep only fixed, non-sensitive diagnostics: Auth lookup failures (stage/code/status only),
  // our own fixed error messages, and (when RAZ_AUTH_DIAG=1) the Auth refresh trace written by src/lib/supabase/auth-diagnostics.ts.
  const diagnosticTrace = process.env.RAZ_AUTH_DIAG === '1';
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3000'],
    { env: diagnosticTrace ? { ...env, RAZ_AUTH_DIAG: '1' } : env, stdio: ['ignore', 'pipe', 'pipe'] });
  const traceLines = [];
  const fixedLine = /^(access_lookup_unavailable\b|(?:⨯ )?Error: [A-Za-z ]{1,80} could not be [a-z]+\.?$)/;
  for (const stream of [server.stdout, server.stderr]) {
    let rest = ''; stream.setEncoding('utf8');
    stream.on('data', chunk => {
      const lines = (rest + chunk).split('\n'); rest = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trim();
        if (line.startsWith('AUTHDIAG ')) { if (diagnosticTrace && traceLines.length < 60000) traceLines.push(line.slice(0, 200)); }
        else if (fixedLine.test(line)) console.log(`SERVER ${line.slice(0, 200)}`);
      }
    });
  }
  async function flushTrace() {
    if (!diagnosticTrace) return;
    const counts = {};
    for (const line of traceLines) {
      const match = line.match(/^AUTHDIAG \S+ (proxy|server) path=\S+ (refresh|user) status=(\d+) code=(\S+)$/);
      if (match) { const key = `${match[1]}.${match[2]}.${match[3]}.${match[4]}`; counts[key] = (counts[key] ?? 0) + 1; }
    }
    console.log(`AUTHDIAG_SUMMARY ${JSON.stringify({ lines: traceLines.length, counts })}`);
    for (const line of traceLines.filter(line => !line.includes('proxy-hit')).slice(-120)) console.log(line);
    if (process.env.RAZ_AUTH_DIAG_FILE) await writeFile(process.env.RAZ_AUTH_DIAG_FILE, traceLines.join('\n') + '\n').catch(() => {});
  }
  const exit = once(server, 'exit');
  // The browser suite and the screenshot pass run against this server; the old 5-minute stop cut the screenshots off (ERR_CONNECTION_REFUSED).
  // Package 13 adds Lighthouse and the role journeys to the same server's life.
  const hardStop = setTimeout(() => server.kill('SIGKILL'), 1500000);
  const rows = [];
  try {
    let ready = false;
    for (let i = 0; i < 30; i++) {
      try { if ((await fetch(appOrigin, { redirect: 'error', signal: AbortSignal.timeout(2000) })).status === 200) { ready = true; break; } } catch { /* Bounded startup only. */ }
      await pause(500);
    }
    if (!ready) throw new Error('Disposable HTTP server unavailable');
    const privateWorkers = [];
    for (const [path, expected, session] of sessions) {
      const jar = new Map();
      const client = createServerClient(apiOrigin, publicKey, {
        cookies: { getAll: () => Array.from(jar, ([name, value]) => ({ name, value })), setAll: values => values.forEach(item => jar.set(item.name, item.value)) },
        global: { fetch: (url, init) => {
          if (new URL(String(url)).origin !== apiOrigin) throw new Error('Nonlocal Auth blocked');
          return fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
        } },
      });
      if ((await client.auth.setSession(session)).error) throw new Error('HTTP fixture session unavailable');
      privateWorkers.push({ path, expected, jar });
    }
    const publicPaths = ['/', '/courses', '/courses?q=HTTP', '/courses/load-course-1', '/courses/missing-load-course'];
    const workers = Array.from({ length: 17 }, (_, i) => ({ path: publicPaths[i % publicPaths.length], expected: i % publicPaths.length === 4 ? null : 'HTTP fixture', jar: new Map() })).concat(privateWorkers);
    if (workers.length !== 20) throw new Error('Exactly twenty HTTP fixture workers required');
    const started = performance.now();
    const deadline = started + 60000;
    await Promise.all(workers.map(async worker => {
      let count = 0;
      while (performance.now() < deadline && count++ < 60) {
        const before = performance.now();
        const reply = await fetch(`${appOrigin}${worker.path}`, { redirect: 'manual', signal: AbortSignal.timeout(10000),
          headers: { Cookie: Array.from(worker.jar, ([key, value]) => `${key}=${value}`).join('; ') } });
        for (const cookie of reply.headers.getSetCookie()) {
          const [pair] = cookie.split(';'); const separator = pair.indexOf('=');
          if (separator > 0) worker.jar.set(pair.slice(0, separator), pair.slice(separator + 1));
        }
        const body = await reply.text();
        // Next streams an async notFound() as HTTP 200 after headers are sent.
        // Require the real missing-page UI AND its noindex marker in that case.
        // https://nextjs.org/docs/app/api-reference/file-conventions/not-found
        const missing = worker.expected === null;
        const validStatus = missing ? [200, 404].includes(reply.status) : reply.status === 200;
        const validContent = missing ? body.includes('الصفحة غير موجودة') && /name="robots"[^>]*content="[^"]*noindex/.test(body)
          : body.includes(worker.expected);
        if (!validStatus || !validContent
          || body.includes('تعذر تحميل مساحة العمل')) throw new Error(`HTTP load response failed: ${worker.path} status=${reply.status}`);
        const elapsed = performance.now() - before;
        rows.push({ path: worker.path, ms: elapsed, bytes: Buffer.byteLength(body) });
        await pause(Math.max(0, 1000 - elapsed));
      }
    }));
    const byPath = [...new Set(rows.map(row => row.path))].map(path => {
      const group = rows.filter(row => row.path === path).sort((a, b) => a.ms - b.ms);
      return { path, requests: group.length, p95_ms: Math.round(group[Math.ceil(group.length * 0.95) - 1].ms),
        max_ms: Math.round(group.at(-1).ms), bytes: group.reduce((sum, row) => sum + row.bytes, 0) };
    });
    if (rows.length < 200 || byPath.some(row => row.p95_ms > 5000)) throw new Error('Disposable HTTP baseline threshold failed');
    console.log(`HTTP_LOAD ${JSON.stringify({ scope: 'isolated CI baseline; no production SLA or edge/CDN/WAF acceptance',
      workers: 20, duration_seconds: Math.round((performance.now() - started) / 1000), maximum_requests: 1200,
      requests: rows.length, errors: 0, seeded_courses: 100, seeded_offerings: 200, seeded_sessions: 800, by_path: byPath })}`);
    const reuseSeen = () => traceLines.filter(line => line.includes('code=refresh_token_already_used')).length;
    if (browserSessions) await checkTrainingBrowser({ appOrigin, apiOrigin, publicKey, sessions: await browserSessions(),
      // API fixtures and browser cookies must not independently rotate the same
      // refresh token during long acceptance journeys. Both use real sign-ins.
      operatorSession: (await browserSessions(['training'])).training, certificate, sql });
    // Package 13: Lighthouse (mobile) on the visitor pages and on «دوراتي» with a fresh learner sign-in of its own (its cookies live in
    // Lighthouse's Chrome jar, so a refresh during the run rotates normally and never reuses a token another client holds).
    if (browserSessions) {
      const { checkLighthouse } = await import('./check-lighthouse.mjs');
      const learnerCookies = async () => {
        const jar = new Map();
        const client = createServerClient(apiOrigin, publicKey, {
          cookies: { getAll: () => Array.from(jar, ([name, value]) => ({ name, value })), setAll: values => values.forEach(item => jar.set(item.name, item.value)) },
          global: { fetch: (url, init) => {
            if (new URL(String(url)).origin !== apiOrigin) throw new Error('Nonlocal Auth blocked');
            return fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
          } },
        });
        if ((await client.auth.setSession((await browserSessions(['lifecycle'])).lifecycle)).error) throw new Error('Lighthouse fixture session unavailable');
        return Array.from(jar, ([name, value]) => ({ name, value }));
      };
      await checkLighthouse({ appOrigin, pages: [{ path: '/' }, { path: '/courses' }, { path: '/courses/load-course-1', label: '/courses/[slug]' },
        { path: '/access' }, { path: '/my-courses', cookies: learnerCookies }] });
    }
    // Reuse of a rotated refresh token makes Auth revoke the whole session. It means some code rotated a token it could not store.
    if (diagnosticTrace && reuseSeen()) throw new Error(`Auth refresh-token reuse detected: ${reuseSeen()}`);
  } finally {
    clearTimeout(hardStop); await flushTrace(); server.kill('SIGTERM');
    const force = setTimeout(() => server.kill('SIGKILL'), 5000);
    try { await exit; } finally {
      clearTimeout(force); gateway.closeAllConnections(); gateway.close();
      await rm(certificateDirectory, { recursive: true, force: true });
    }
  }
}
