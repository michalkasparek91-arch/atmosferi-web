import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sendAlert } from './lib/panel-alerts.mjs';

test('an alert goes to the edge function once per kind in six hours', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'alerts-')), calls = [];
  const fetcher = async (url, options) => { calls.push([url, JSON.parse(options.body), options.headers.apikey]); return new Response('{"ok":true}', { status: 200 }); };
  const connection = { url: 'https://abc.supabase.co', key: 'sb_secret_x' };
  assert.deepEqual(await sendAlert(dir, connection, 'pad', 'Panel spadl', 'text', { fetcher, now: 1000 }), { sent: true });
  assert.deepEqual(await sendAlert(dir, connection, 'pad', 'Panel spadl', 'text', { fetcher, now: 2000 }), { skipped: 'throttled' });
  assert.deepEqual(await sendAlert(dir, connection, 'import', 'Import', 'text', { fetcher, now: 2000 }), { sent: true });
  assert.deepEqual(await sendAlert(dir, connection, 'pad', 'Panel spadl', 'text', { fetcher, now: 1000 + 6 * 3600000 + 1 }), { sent: true });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], ['https://abc.supabase.co/functions/v1/panel-upozorneni', { predmet: 'Panel spadl', text: 'text' }, 'sb_secret_x']);
  const missing = async () => new Response('', { status: 404 });
  assert.deepEqual(await sendAlert(dir, connection, 'sber', 'x', 'y', { fetcher: missing }), { skipped: 'not-deployed' });
});
