import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { REMOVAL_ENTITIES } from '../src/lib/removal/plan';

const source = readFileSync(new URL('../src/lib/removal/actions.ts', import.meta.url), 'utf8');

/** Splits the server-action file into its exported async functions: name -> body. */
function exportedBodies(): Map<string, string> {
  const result = new Map<string, string>();
  const starts = [...source.matchAll(/^export async function (\w+)\(/gm)];
  starts.forEach((match, index) => result.set(match[1], source.slice(match.index!, starts[index + 1]?.index ?? source.length)));
  return result;
}

test('the removal server actions are exactly preview, apply and restore, and nothing else is exported', () => {
  assert.deepEqual([...exportedBodies().keys()].sort(), ['applyRemoval', 'previewRemoval', 'restoreRemoved']);
  assert.ok(source.startsWith("'use server'"));
});

test('every removal action validates its input and checks who is calling before it touches the database', () => {
  for (const [name, body] of exportedBodies()) {
    const guard = body.search(/await (actor|staff)\(/);
    const touch = body.search(/\.rpc\(|callAdminUsers\(/);
    assert.ok(guard > -1, `${name} never checks the caller`);
    assert.ok(touch === -1 || guard < touch, `${name} reaches the database before checking the caller`);
    assert.match(body, /UUID\.test\(id\)/, `${name} accepts an id without validating it`);
  }
});

test('accounts and training records need their own permission; the user path re-reads the plan and checks the version it was shown', () => {
  assert.match(source, /e === 'user' \? 'users\.manage' : isTraining\(e\) \? 'training\.manage'/);
  const apply = exportedBodies().get('applyRemoval')!;
  assert.match(apply, /version/);
  assert.match(apply, /admin_user_delete_preview/);
});

test('the confirmation dialog never asks for a typed name or a reason', () => {
  const dialog = readFileSync(new URL('../src/components/ui/removal-dialog.tsx', import.meta.url), 'utf8');
  assert.ok(!/<input|<textarea/.test(dialog), 'the dialog must be preview + one confirm button only');
});

test('every RemovalButton / RestoreButton call site names a known entity', () => {
  const known = new Set<string>([...REMOVAL_ENTITIES, 'material']);
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx$/.test(name)) for (const m of readFileSync(path, 'utf8').matchAll(/<(?:RemovalButton|RestoreButton)[^>]*entity="(\w+)"/g)) found.push(m[1]);
    }
  };
  walk(new URL('../src', import.meta.url).pathname);
  assert.ok(found.length >= 8, `expected the dialog wired on all admin screens, found ${found.length}`);
  for (const entity of found) assert.ok(known.has(entity), `unknown entity ${entity}`);
  for (const entity of ['category', 'course', 'offering', 'session', 'user']) assert.ok(found.includes(entity), `${entity} has no delete button`);
});
