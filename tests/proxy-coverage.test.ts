import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';

// The proxy is the only place that refreshes the session and stores the new cookies. A route that reads the signed-in session
// on the server without passing through it sees a stale cookie (see src/lib/supabase/refresh-guard.ts).
const root = new URL('../', import.meta.url).pathname;
const app = join(root, 'src/app');
const serverClient = join(root, 'src/lib/supabase/server.ts');

const matcher = [...readFileSync(join(root, 'src/proxy.ts'), 'utf8').split('matcher:')[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
const covered = (route: string) => matcher.some(pattern => new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('/:path\\*', '(?:/.*)?')}$`).test(route));

// Public pages that look at the session only to adapt a button; they must stay cacheable, so they are not routed through the proxy.
// /courses reads it only to show «notify me» as already chosen (12b-2); /courses/x for the same button and the registration link.
const OPPORTUNISTIC_PUBLIC_READERS = new Set(['/courses', '/courses/x']);

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join(root, 'src', spec.slice(2)) : spec.startsWith('.') ? join(dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}
const importsOf = (file: string) => [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(match => resolveImport(file, match[1])).filter((path): path is string => Boolean(path));
function reaches(entry: string, target: string, seen = new Set<string>()): boolean {
  if (entry === target) return true;
  if (seen.has(entry)) return false;
  seen.add(entry);
  return importsOf(entry).some(next => reaches(next, target, seen));
}
function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(directory, entry.name)) : [join(directory, entry.name)]);
}

test('every route that reads the session on the server goes through the proxy', () => {
  const uncovered: string[] = [];
  for (const file of walk(app).filter(path => /(?:^|\/)(?:page\.tsx|route\.ts)$/.test(path))) {
    const folder = dirname(relative(app, file));
    const route = '/' + folder.split(sep).filter(part => part !== '.' && !/^\(.*\)$/.test(part)).map(part => part.startsWith('[') ? 'x' : part).join('/');
    const layouts: string[] = [];
    for (let current = dirname(file); current.startsWith(app); current = dirname(current)) {
      for (const name of ['layout.tsx', 'template.tsx']) if (existsSync(join(current, name))) layouts.push(join(current, name));
    }
    if (![file, ...layouts].some(entry => reaches(entry, serverClient))) continue;
    if (!covered(route) && !OPPORTUNISTIC_PUBLIC_READERS.has(route)) uncovered.push(route);
  }
  assert.deepEqual(uncovered, [], `Routes reading the session without the proxy: add them to the matcher in src/proxy.ts`);
});

test('the matcher keeps the private areas and the two session-reading handlers', () => {
  for (const route of ['/admin/users', '/my-courses/x/learn', '/api/learner-section', '/certificate-assets/x', '/account']) assert.equal(covered(route), true, route);
  for (const route of ['/', '/courses', '/verify']) assert.equal(covered(route), false, route);
});
