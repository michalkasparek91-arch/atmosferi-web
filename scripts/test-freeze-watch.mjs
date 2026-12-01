// A blocked main thread is a freeze (and leaves a CPU profile); the clock thread kept time meanwhile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFreezeWatch } from './lib/freeze-watch.mjs';

test('a busy main thread is classified as a freeze and its profile is kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'freeze-'));
  try {
    const watch = startFreezeWatch(dir, { windowMs: 2500 });
    await new Promise(r => setTimeout(r, 1200)); // clock thread and profiler up
    const start = Date.now();
    while (Date.now() - start < 4000) { /* the panel stuck in synchronous work */ }
    assert.equal(await watch.classify(Date.now() - start), 'freeze');
    await new Promise(r => setTimeout(r, 3500)); // the window ends and is written
    const files = readdirSync(join(dir, 'profiles'));
    assert.ok(files.some(f => f.endsWith('.cpuprofile')), 'profile written');
    watch.stop();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
