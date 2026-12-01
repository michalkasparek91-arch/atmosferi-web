// Tells a frozen panel from a sleeping computer, and keeps a CPU profile of every real freeze.
//
// A clock thread ticks every second on its own. When the whole computer sleeps, that thread misses its ticks too
// and reports the gap; when only the panel's main thread is blocked, the clock thread stays on time. A freeze
// with a matching gap in the clock thread is sleep, not a problem of the panel.
//
// The V8 sampling profiler runs in two-minute windows (10 ms samples, little overhead). A window is thrown away
// unless a real freeze happened in it; then it is written to profiles/ (the last three are kept), so the place
// where the panel was stuck can be read off the profile instead of guessed from the activity list.
import { Worker } from 'node:worker_threads';
import { Session } from 'node:inspector/promises';
import { mkdir, writeFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const clockSource = `
const { parentPort } = require('node:worker_threads');
let last = Date.now();
setInterval(() => { const now = Date.now(), gap = now - last - 1000; last = now; if (gap > 3000) parentPort.postMessage({ from: now - gap, to: now }); }, 1000);
`;

export function startFreezeWatch(dir, { windowMs = 120000, keep = 3, log = () => {} } = {}) {
  const pauses = [];
  let clock = null, stopped = false;
  try {
    clock = new Worker(clockSource, { eval: true });
    clock.unref();
    clock.on('message', pause => { pauses.push(pause); if (pauses.length > 50) pauses.shift(); });
    clock.on('error', () => {});
  } catch { /* without the clock every freeze counts as a freeze */ }

  let session = null, windowStart = 0, previous = null, keepCurrent = false;
  const folder = join(dir, 'profiles');
  async function save(profile, start, label) {
    try {
      await mkdir(folder, { recursive: true });
      const name = new Date(start).toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.cpuprofile';
      await writeFile(join(folder, name), JSON.stringify(profile));
      const files = (await readdir(folder)).filter(n => n.endsWith('.cpuprofile')).sort();
      for (const old of files.slice(0, -keep)) await unlink(join(folder, old)).catch(() => {});
      log('Profil zamrznutí uložen: profiles/' + name + (label ? ' (' + label + ')' : ''));
    } catch { /* diagnostics only */ }
  }
  async function cycle() {
    try {
      await session.post('Profiler.start');
      windowStart = Date.now();
    } catch { return; }
    setTimeout(async () => {
      if (stopped) return;
      try {
        const { profile } = await session.post('Profiler.stop');
        if (keepCurrent) await save(profile, windowStart);
        previous = keepCurrent ? null : { profile, start: windowStart, end: Date.now() };
      } catch { /* profiler gone */ }
      keepCurrent = false;
      void cycle();
    }, windowMs).unref();
  }
  (async () => {
    try {
      session = new Session();
      session.connect();
      await session.post('Profiler.enable');
      await session.post('Profiler.setSamplingInterval', { interval: 10000 });
      await cycle();
    } catch { session = null; }
  })();

  return {
    stop() { stopped = true; void clock?.terminate(); try { session?.disconnect(); } catch { /* gone */ } },
    // Called by the freeze monitor once the main thread runs again; answers (a moment later, when the clock
    // thread's message has arrived) whether the gap was the computer sleeping.
    classify(lagMs) {
      const end = Date.now(), start = end - lagMs;
      return new Promise(resolve => setTimeout(() => {
        const slept = pauses.some(p => p.to >= start && p.from <= end && (p.to - p.from) >= lagMs * 0.6);
        if (!slept && session) {
          if (previous && start <= previous.end) { void save(previous.profile, previous.start, 'předchozí okno'); previous = null; }
          if (end >= windowStart) keepCurrent = true;
        }
        resolve(slept ? 'sleep' : 'freeze');
      }, 1500));
    },
  };
}
