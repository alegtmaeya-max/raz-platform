import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPublishableSupabaseKey } from '../src/lib/public-supabase-key';
import { supabaseConfig } from '../src/lib/config';

test('public configuration accepts only modern publishable keys and fails closed', () => {
  const savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const savedKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.example.test';
    for (const value of ['', 'sb_secret_fixture_not_a_real_key', 'eyJhbGciOiJIUzI1NiJ9.fixture.signature', 'sb_publishable_', ' sb_publishable_fixture']) {
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = value;
      assert.equal(isPublishableSupabaseKey(value), false);
      assert.equal(supabaseConfig(), null);
    }
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixture_not_a_real_key';
    assert.equal(supabaseConfig()?.key, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  } finally {
    if (savedUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl;
    if (savedKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = savedKey;
  }
});

test('Next rejects a misplaced secret before building and does not echo its value', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'raz-public-config-'));
  try {
    await mkdir(join(directory, 'src/lib'), { recursive: true });
    await copyFile(new URL('../next.config.ts', import.meta.url), join(directory, 'next.config.ts'));
    await copyFile(new URL('../src/lib/deployment-target.ts', import.meta.url), join(directory, 'src/lib/deployment-target.ts'));
    await copyFile(new URL('../src/lib/public-supabase-key.ts', import.meta.url), join(directory, 'src/lib/public-supabase-key.ts'));
    const fixture = 'sb_secret_fixture_must_never_be_logged';
    const result = spawnSync(process.execPath, [join(process.cwd(), 'node_modules/next/dist/bin/next'), 'build', directory, '--webpack'], {
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fixture },
      encoding: 'utf8', timeout: 20000,
    });
    const output = result.stdout + result.stderr;
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    assert.match(output, /must be a modern sb_publishable_ key/);
    assert.ok(!output.includes(fixture), 'rejection must not log the key');
    assert.doesNotMatch(output, /Creating an optimized production build/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
