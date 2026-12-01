// Keeps the local panel running: starts de-agency-dashboard.mjs and starts it again whenever it ends,
// with a growing pause after quick repeated crashes (3 s → 1 min). The reason of every end goes to
// dashboard-node.log, so a crash is visible instead of a page that silently stops loading.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const workDir = fileURLToPath(new URL('../artifacts/private/lead-finder/de-agencies/', import.meta.url));
const entry = fileURLToPath(new URL('./de-agency-dashboard.mjs', import.meta.url));
const logFile = join(workDir, 'dashboard-node.log');
mkdirSync(workDir, { recursive: true });
const stamp = () => new Date().toLocaleString('sv-SE').replace(' ', 'T');
const log = line => { try { appendFileSync(logFile, stamp() + ' ' + line + '\n'); } catch { /* the panel keeps running */ } };

let pause = 3000, stopping = false, child;
function start() {
  const started = Date.now();
  let tail = '';
  child = spawn(process.execPath, [entry], { stdio: ['ignore', 'inherit', 'pipe'], windowsHide: true });
  child.stderr.on('data', chunk => { process.stderr.write(chunk); tail = (tail + chunk).slice(-1500); });
  child.on('exit', (code, signal) => {
    if (stopping) return;
    // Running for five minutes counts as healthy again: the next crash restarts quickly.
    if (Date.now() - started > 5 * 60000) pause = 3000;
    const reason = tail.split('\n').map(s => s.trim()).filter(s => s && !/^#\s*$/.test(s)).slice(-4).join(' | ');
    log(`Panel skončil (${signal || 'kód ' + code})${reason ? ': ' + reason.slice(0, 600) : ''}. Znovu za ${Math.round(pause / 1000)} s.`);
    // The panel reads this on its next start and sends an e-mail (it holds the admin key, the supervisor does not).
    // Stopped from outside (the restart command: exit code -1 / 4294967295, or a signal) is not a crash.
    const stopped = signal || code === -1 || code === 4294967295 || code === 0;
    const cause = reason.split(' | ').filter(l => !/ExperimentalWarning|trace-warnings/.test(l)).join(' | ');
    if (!stopped) try { writeFileSync(join(workDir, 'last-exit.json'), JSON.stringify({ at: Date.now(), code, reason: (cause || 'neošetřená chyba, podrobnosti v dashboard-node.log').slice(0, 600), uptime: Date.now() - started })); } catch { /* best effort */ }
    setTimeout(start, pause);
    pause = Math.min(pause * 2, 60000);
  });
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, () => { stopping = true; child?.kill(); process.exit(0); });
start();
