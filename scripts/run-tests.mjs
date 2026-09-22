import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);

async function findTests(directory) {
  const tests = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = new URL(entry.name, directory);
    if (entry.isDirectory() && entry.name !== 'helpers') {
      tests.push(...await findTests(new URL(`${entry.name}/`, directory)));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      tests.push(fileURLToPath(path));
    }
  }
  return tests;
}

const tests = (await findTests(new URL('tests/', root))).sort();
if (!tests.length) throw new Error('No test files found under tests/');

const child = spawn(process.execPath, ['--no-wasm-code-gc', '--import', 'tsx', '--test', ...tests], {
  cwd: fileURLToPath(root),
  stdio: 'inherit',
  // Tests use local fixtures only; never inherit credentials for live services.
  env: Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !/SUPABASE|DATABASE_URL|POSTGRES|TURNSTILE|PHONE_AUTH/i.test(name))),
});
child.once('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.once('exit', (code) => { process.exitCode = code ?? 1; });
