#!/usr/bin/env node
// Package 13: after `next build`, prove that no server secret reached the browser bundle and report the
// JavaScript each page ships (gzip). Fails on a secret, or on a page over its budget.
//   node scripts/check-client-bundle.mjs [--budget-kb=230] [--json=path]
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import vm from 'node:vm';

const root = new URL('..', import.meta.url).pathname;
const next = join(root, '.next');
const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')));
const budgetKb = Number(args['budget-kb'] ?? 230);
const failures = [];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

// 1) Secrets. Names of server-only variables, Supabase secret keys and service-role JWTs must never appear.
const staticFiles = walk(join(next, 'static')).filter((path) => /\.(js|css|json|txt|html)$/.test(path));
const patterns = [
  [/sb_secret_[A-Za-z0-9_-]{8,}/, 'a Supabase secret key'],
  [/service_role/, 'the service_role name'],
  [/c2VydmljZV9yb2xl/, 'a service-role JWT (base64 "service_role")'],
  [/SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY|TURNSTILE_SECRET|RESEND_API_KEY|SMTP_PASS/, 'a server-only variable name'],
];
// Any non-public variable that is set while this runs (CI or Vercel build) must not appear by value either.
const secretValues = Object.entries(process.env)
  .filter(([name, value]) => !name.startsWith('NEXT_PUBLIC_') && value && value.length >= 16 && /(KEY|SECRET|TOKEN|PASSWORD|PASS)$/.test(name))
  .map(([name, value]) => [name, value]);
for (const path of staticFiles) {
  const text = readFileSync(path, 'utf8');
  for (const [pattern, label] of patterns) if (pattern.test(text)) failures.push(`${path.slice(root.length)} contains ${label}`);
  for (const [name, value] of secretValues) if (text.includes(value)) failures.push(`${path.slice(root.length)} contains the value of ${name}`);
}

// 2) JavaScript per page: the root chunks plus every chunk the page's client components load.
const build = JSON.parse(readFileSync(join(next, 'build-manifest.json'), 'utf8'));
// Polyfills are served with nomodule, so modern browsers never download them; they are left out.
const rootChunks = [...build.rootMainFiles ?? []];
const gz = new Map();
const size = (file) => {
  if (!gz.has(file)) gz.set(file, gzipSync(readFileSync(join(next, file))).length);
  return gz.get(file);
};
const pages = [];
for (const path of walk(join(next, 'server', 'app')).filter((p) => p.endsWith('page_client-reference-manifest.js'))) {
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(readFileSync(path, 'utf8'), sandbox);
  for (const [route, manifest] of Object.entries(sandbox.__RSC_MANIFEST ?? {})) {
    const chunks = new Set(rootChunks);
    for (const module of Object.values(manifest.clientModules ?? {})) {
      for (const chunk of module.chunks ?? []) if (typeof chunk === 'string' && chunk.endsWith('.js')) chunks.add(decodeURIComponent(chunk.replace(/^\/?_next\//, '')));
    }
    const bytes = [...chunks].reduce((sum, file) => sum + size(file), 0);
    pages.push({ route: route.replace(/\/page$/, '') || '/', kb: Math.round(bytes / 102.4) / 10 });
  }
}
pages.sort((a, b) => b.kb - a.kb);
console.log('JavaScript per page (gzip, kB):');
for (const page of pages) console.log(`  ${String(page.kb).padStart(7)}  ${page.route}`);
for (const page of pages) if (page.kb > budgetKb) failures.push(`${page.route} ships ${page.kb} kB of JavaScript (budget ${budgetKb} kB)`);
if (args.json) writeFileSync(args.json, JSON.stringify({ budgetKb, pages }, null, 2));

console.log(`Scanned ${staticFiles.length} browser files for secrets (${secretValues.length} secret values from the environment).`);
if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  process.exit(1);
}
console.log('OK: no secret in the browser bundle; every page within budget.');
