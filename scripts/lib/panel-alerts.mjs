// E-mail upozornění z panelu (edge funkce panel-upozorneni v Zrobee, adresát je pevně v ní).
// Stejný druh upozornění jde nejvýš jednou za 6 hodin; co a kdy odešlo, je v alerts.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { authHeaders } from './zrobee-admin.mjs';

export async function sendAlert(workDir, connection, kind, predmet, text, { fetcher = fetch, now = Date.now(), every = 6 * 3600000 } = {}) {
  const file = join(workDir, 'alerts.json');
  let sent = {};
  try { sent = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first alert */ }
  if (sent[kind] && now - sent[kind] < every) return { skipped: 'throttled' };
  if (!connection) return { skipped: 'no-admin' };
  const res = await fetcher(`${connection.url}/functions/v1/panel-upozorneni`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { ...authHeaders(connection.key), 'Content-Type': 'application/json' },
    body: JSON.stringify({ predmet, text }),
  });
  if (res.status === 404) return { skipped: 'not-deployed' };
  if (!res.ok) throw new Error('Upozornění HTTP ' + res.status);
  sent[kind] = now;
  try { writeFileSync(file, JSON.stringify(sent)); } catch { /* sent anyway */ }
  return { sent: true };
}
