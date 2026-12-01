// Start test: launches a second panel on port 4399 and checks it gets up and answers through its gateway.
// It catches crashes that only happen when the whole panel loads (e.g. 1. 12. 0:40, a worker exiting
// during start). Run it before restarting the real panel after a change: node test-dashboard-start.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';

test('the panel starts and answers', { timeout: 120000 }, async () => {
  const child = spawn(process.execPath, [new URL('./de-agency-dashboard.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    { env: { ...process.env, DASHBOARD_PORT: '4399', DASHBOARD_SMOKE: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const code = await new Promise(resolve => child.on('exit', resolve));
  assert.match(out, /SMOKE OK/, out.slice(-2000));
  assert.equal(code, 0);
});
