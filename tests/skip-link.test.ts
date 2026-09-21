import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { join } from 'node:path';

function appFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? appFiles(path) : entry.isFile() && entry.name.endsWith('.tsx') ? [path] : [];
  });
}

test('every skip-link target can receive programmatic focus without entering the normal tab order', () => {
  const layout = readFileSync(new URL('../src/app/layout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /href="#main"[^>]*>تجاوز إلى المحتوى<\/a>/);
  let targets = 0;
  for (const path of appFiles(new URL('../src/app/', import.meta.url).pathname)) {
    const source = readFileSync(path, 'utf8');
    for (const match of source.matchAll(/<main\b[^>]*\bid="main"[^>]*>/g)) {
      targets += 1;
      assert.match(match[0], /\btabIndex=\{-1\}/, path);
    }
  }
  assert.ok(targets > 0, 'Expected at least one #main skip-link target');
});
