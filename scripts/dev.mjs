import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The supervised QA preview supplies Vite-style flags. Keep Next.js as the
// development server and translate only those two compatibility options.
const received = process.argv.slice(2);
if (received.includes('--strictPort') && !received.includes('--port') && !received.includes('-p')) {
  throw new Error('A strict preview requires an explicit port');
}
const args = received.filter((arg) => arg !== '--strictPort').map((arg) => arg === '--host' ? '--hostname' : arg);
// Next.js does not retry an occupied port when --port is explicit.
const child = spawn(process.execPath, [fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url)), 'dev', '--webpack', ...args], { stdio: 'inherit' });
child.once('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.once('exit', (code) => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
