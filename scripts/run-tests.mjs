// All panel tests with one command: node scripts/run-tests.mjs  (from the repository root, or here: node run-tests.mjs)
// Runs every test-*.mjs next to this file, the start test last (it launches a second panel on port 4399).
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const files = readdirSync(here).filter(f => /^test-.*\.mjs$/.test(f)).sort((a, b) => (a === 'test-dashboard-start.mjs') - (b === 'test-dashboard-start.mjs') || a.localeCompare(b));
const result = spawnSync(process.execPath, ['--no-warnings', '--test', '--test-concurrency=1', ...files.map(f => join(here, f))], { stdio: 'inherit' });
process.exit(result.status ?? 1);
