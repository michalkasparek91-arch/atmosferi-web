import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
// The Zrobee production project; a stored key is only ever sent here.
export const zrobeeProject = 'https://uminqrrkflgldlfeaypn.supabase.co';
const projectRef = 'uminqrrkflgldlfeaypn';
const keyFile = () => process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Atmosferi', 'zrobee-admin', 'key.xml') : null;
const validKey = key => /^(eyJ[\w-]+\.[\w-]+\.[\w-]+|sb_secret_[\w-]{20,})$/.test(key || '');

// What the Zrobee admin already holds per country, mirrored read-only into zrobee-catalog.sqlite.
// The admin's own country (akvizice_kontakty.zeme) decides which contacts belong to a market.

export function initAdminMirror(db) {
  db.exec(`create table if not exists admin_leads(lead_id text primary key, country text not null, email text, phone text, host text,
      subs text, marketing integer, updated text, pass integer);
    create index if not exists admin_leads_country on admin_leads(country);
    create table if not exists admin_sync(country text primary key, cursor_at text, cursor_id text, at integer, full_at integer,
      pass integer, full_running integer, status text, detail text);`);
  const columns = new Set(db.prepare('pragma table_info(places)').all().map(c => c.name));
  if (!columns.has('admin_lead')) db.exec('alter table places add column admin_lead text');
  // Admin contacts' own coordinates, for the territory view. Mirrors made before this read everything once more.
  const adminColumns = new Set(db.prepare('pragma table_info(admin_leads)').all().map(c => c.name));
  if (!adminColumns.has('lat')) db.exec(`alter table admin_leads add column lat real; alter table admin_leads add column lon real;
    update admin_sync set full_at=null, full_running=0 where country<>'*'; delete from admin_sync where country='*';`);
  // How many contacts the admin has in the country, read once at the start of each full pass (progress bar).
  if (!new Set(db.prepare('pragma table_info(admin_sync)').all().map(c => c.name)).has('total')) db.exec('alter table admin_sync add column total integer');
}

// How far the panel's copy of the admin is: per country the contacts read in the running full pass
// (or all, between passes) against the admin's own count. Cheap: index on admin_leads(country).
export function adminProgress(db) {
  let rows = [];
  try {
    rows = db.prepare(`select s.country,s.status,s.at,s.total,coalesce(s.full_running,0) running,s.full_at,s.detail,
        case when s.full_running=1 then (select count(*) from admin_leads a where a.country=s.country and a.pass=s.pass)
          else (select count(*) from admin_leads a where a.country=s.country) end read
      from admin_sync s where s.country<>'*' order by s.country`).all();
  } catch { /* the mirror appears with the first sync */ }
  const syncing = rows.filter(r => r.running || !r.full_at);
  const known = rows.filter(r => Number.isFinite(r.total));
  const total = known.reduce((n, r) => n + r.total, 0), read = known.reduce((n, r) => n + Math.min(r.read, r.total), 0);
  return { countries: rows.map(r => ({ ...r, running: Boolean(r.running) })), syncing: syncing.length > 0,
    read, total, share: !syncing.length ? 1 : total ? read / total : null };
}

// Keys a business is recognised by in both databases.
export const emailKey = v => (v && String(v).trim().toLowerCase()) || null;
export const phoneKey = v => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-8) : null; };
export function hostKey(v) {
  if (!v) return null;
  try { return new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v).hostname.toLowerCase().replace(/^www\./, '') || null; }
  catch { return null; }
}
// Shared hosting and directory hosts say nothing about which business it is.
const sharedHosts = /(^|\.)(facebook\.com|instagram\.com|google\.com|business\.site|wixsite\.com|jimdosite\.com|herold\.at|gelbeseiten\.de|linktr\.ee)$/;

// Connection from the Zrobee repository's own .env (the one its import scripts use). Never logged.
export function adminConnection(repo) {
  let text;
  try { text = readFileSync(join(repo, '.env'), 'utf8'); } catch { return null; }
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2').trim();
  }
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url || '') || !key) return null;
  return { url: url.replace(/\/$/, ''), key };
}

// Where the admin key can come from, without asking: the Zrobee repository's .env, or a key this
// computer stored once (Windows DPAPI, readable only by this user account).
export function adminConfigured(repo) {
  if (adminConnection(repo)) return true;
  const file = keyFile();
  return Boolean(file && existsSync(file));
}

let stored = null;
export async function resolveAdminConnection(repo) {
  const fromEnv = adminConnection(repo);
  if (fromEnv) return fromEnv;
  const file = keyFile();
  if (!file || !existsSync(file)) return null;
  if (stored && stored.until > Date.now()) return stored.connection;
  const { stdout } = await exec('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; [Net.NetworkCredential]::new('',(Import-Clixml -LiteralPath $env:ZROBEE_KEY_FILE)).Password"],
    { windowsHide: true, timeout: 15000, env: { ...process.env, ZROBEE_KEY_FILE: file } });
  const key = stdout.trim();
  if (!validKey(key)) throw new Error('Uložený klíč adminu Zrobee je neplatný, připoj admin znovu.');
  stored = { until: Date.now() + 15 * 60000, connection: { url: zrobeeProject, key } };
  return stored.connection;
}

// The key the Supabase CLI already has access to (the repo is linked to the project), if any.
export async function keyFromCli() {
  try {
    const { stdout } = await exec('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      `supabase projects api-keys --project-ref ${projectRef} -o json`], { windowsHide: true, timeout: 20000, maxBuffer: 1 << 20 });
    const keys = JSON.parse(stdout.slice(stdout.indexOf('[')));
    const pick = keys.find(k => k.name === 'service_role' && validKey(k.api_key)) || keys.find(k => /secret/i.test(k.type || k.name) && validKey(k.api_key));
    return pick?.api_key || null;
  } catch { return null; }
}

// Check the key against the admin, then keep it encrypted for this Windows user.
export async function storeAdminKey(key, fetcher = fetch) {
  key = String(key || '').trim();
  if (!validKey(key)) throw new Error('Tohle nevypadá jako service_role (secret) klíč Zrobee.');
  // Checking the key: one tiny request. A timeout here means the panel (or the network) was busy, not a wrong key.
  try { await restClient({ url: zrobeeProject, key }, fetcher, 90000)('akvizice_kontakty', { select: 'lead_id', limit: '1' }); }
  catch (error) { throw /abort|timeout/i.test(error.message) ? new Error('Supabase neodpověděl včas (nebo byl panel zaneprázdněný). Zkus to prosím znovu.') : error; }
  const file = keyFile();
  if (!file) throw new Error('Klíč jde uložit jen ve Windows.');
  const child = execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; $k=[Console]::In.ReadLine(); New-Item -ItemType Directory -Force -Path (Split-Path $env:ZROBEE_KEY_FILE) | Out-Null; ConvertTo-SecureString $k -AsPlainText -Force | Export-Clixml -LiteralPath $env:ZROBEE_KEY_FILE"],
    { windowsHide: true, timeout: 15000, env: { ...process.env, ZROBEE_KEY_FILE: file } });
  const done = new Promise((resolve, reject) => child.on('exit', code => code === 0 ? resolve() : reject(new Error('Klíč se nepodařilo uložit.'))).on('error', reject));
  child.stdin.end(key + '\n');
  await done;
  stored = { until: Date.now() + 15 * 60000, connection: { url: zrobeeProject, key } };
}

function restClient({ url, key }, fetcher = fetch, timeout = 30000) {
  return async (table, params) => {
    const response = await fetcher(`${url}/rest/v1/${table}?${new URLSearchParams(params)}`, {
      headers: authHeaders(key), redirect: 'error',
      signal: AbortSignal.timeout(timeout) });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`Admin Zrobee HTTP ${response.status}${/message/.test(body) ? ': ' + (JSON.parse(body).message || '').slice(0, 160) : ''}`);
    }
    return response.json();
  };
}

// The admin's count of rows matching a filter (Content-Range of a one-row read). Null if it cannot tell.
async function countRows({ url, key }, table, params, fetcher = fetch) {
  try {
    const response = await fetcher(`${url}/rest/v1/${table}?${new URLSearchParams({ ...params, limit: '1' })}`, {
      headers: { ...authHeaders(key), Prefer: 'count=exact' }, redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) return null;
    const total = Number((response.headers.get('content-range') || '').split('/')[1]);
    return Number.isFinite(total) ? total : null;
  } catch { return null; }
}

// New sb_secret_ keys go in apikey only; legacy JWT keys also as the bearer token.
export const authHeaders = key => ({ apikey: key, ...(key.startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {}), Accept: 'application/json' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function write(db, apply) {
  for (let attempt = 0; ; attempt++) {
    try {
      db.exec('begin immediate');
      try { const result = apply(); db.exec('commit'); return result; } catch (error) { db.exec('rollback'); throw error; }
    } catch (error) {
      if (!/locked|busy/i.test(error.message) || attempt >= 8) throw error;
      await sleep(1000 + attempt * 1000);
    }
  }
}

// Pull contacts changed since the last run (keyset on aktualizovano_at, lead_id). Once a week a full
// pass re-reads the market and drops contacts the admin no longer lists for it.
export async function syncAdmin(db, country, connection, { fetcher = fetch, pageSize = 1000, maxPages = 40, now = Date.now(), fullEvery = 7 * 86400000, pause = 0 } = {}) {
  const get = restClient(connection, fetcher);
  const state = db.prepare('select * from admin_sync where country=?').get(country) || {};
  let pass = state.pass || 0, fullRunning = Boolean(state.full_running), cursorAt = state.cursor_at || null, cursorId = state.cursor_id || null;
  let total = state.total ?? null;
  if (!fullRunning && (!state.full_at || now - state.full_at > fullEvery)) { pass++; fullRunning = true; cursorAt = cursorId = null; total = null; }
  // One count per full pass, for the progress bar next to the admin connection.
  if (fullRunning && total == null) total = await countRows(connection, 'akvizice_kontakty', { select: 'lead_id', zeme: 'eq.' + country }, fetcher);
  const save = (status, extra = {}) => db.prepare(`insert into admin_sync(country,cursor_at,cursor_id,at,pass,full_running,full_at,status,detail,total)
      values(?,?,?,?,?,?,?,?,null,?) on conflict(country) do update set cursor_at=excluded.cursor_at,cursor_id=excluded.cursor_id,at=excluded.at,
      pass=excluded.pass,full_running=excluded.full_running,full_at=excluded.full_at,status=excluded.status,detail=null,total=excluded.total`)
    .run(country, cursorAt, cursorId, now, pass, Number(fullRunning), extra.fullAt ?? state.full_at ?? null, status, total);
  let pages = 0, changed = 0, finished = false;
  try {
    if (fullRunning) await write(db, () => save('running'));
    while (pages < maxPages) {
      const params = { select: 'lead_id,aktualizovano_at', zeme: 'eq.' + country, order: 'aktualizovano_at.asc,lead_id.asc', limit: String(pageSize) };
      if (cursorAt) params.or = `(aktualizovano_at.gt."${cursorAt}",and(aktualizovano_at.eq."${cursorAt}",lead_id.gt.${cursorId}))`;
      const page = await get('akvizice_kontakty', params);
      pages++;
      if (page.length) {
        const leads = [];
        for (let i = 0; i < page.length; i += 100) {
          const ids = page.slice(i, i + 100).map(r => r.lead_id);
          leads.push(...await get('marketing_leads', { select: 'id,email,phone,phone_norm,website,subcategory_ids,marketing_notifications,latitude,longitude', id: `in.(${ids.join(',')})` }));
        }
        const byId = new Map(leads.map(l => [l.id, l]));
        cursorAt = page.at(-1).aktualizovano_at; cursorId = page.at(-1).lead_id;
        changed += await write(db, () => {
          const put = db.prepare(`insert into admin_leads(lead_id,country,email,phone,host,subs,marketing,updated,pass,lat,lon) values(?,?,?,?,?,?,?,?,?,?,?)
            on conflict(lead_id) do update set country=excluded.country,email=excluded.email,phone=excluded.phone,host=excluded.host,
            subs=excluded.subs,marketing=excluded.marketing,updated=excluded.updated,pass=excluded.pass,lat=excluded.lat,lon=excluded.lon`);
          let n = 0;
          for (const row of page) {
            const lead = byId.get(row.lead_id);
            if (!lead) continue;
            const host = hostKey(lead.website);
            put.run(row.lead_id, country, emailKey(lead.email), phoneKey(lead.phone_norm || lead.phone), host && !sharedHosts.test(host) ? host : null,
              JSON.stringify(Array.isArray(lead.subcategory_ids) ? lead.subcategory_ids : []), lead.marketing_notifications === false ? 0 : 1,
              row.aktualizovano_at, pass, Number.isFinite(lead.latitude) ? lead.latitude : null, Number.isFinite(lead.longitude) ? lead.longitude : null);
            n++;
          }
          save('running');
          return n;
        });
      }
      if (page.length < pageSize) { finished = true; break; }
      if (pause) await new Promise(r => setTimeout(r, pause)); // a breather for the admin database between pages
    }
    await write(db, () => {
      let fullAt;
      if (finished && fullRunning) {
        changed += Number(db.prepare('delete from admin_leads where country=? and coalesce(pass,0)<>?').run(country, pass).changes);
        fullRunning = false; fullAt = now;
      }
      save(finished ? 'ready' : 'running', { fullAt });
    });
    return { country, pages, changed, finished };
  } catch (error) {
    db.prepare(`insert into admin_sync(country,at,status,detail) values(?,?,'error',?) on conflict(country) do update set at=excluded.at,status='error',detail=excluded.detail`)
      .run(country, now, error.message.slice(0, 240));
    throw error;
  }
}

// The gentle variant the panel uses: one request for all switched-on countries ("what changed since the
// last time?"), and a full re-read of one country at a time only once a month (or for a new country).
// Returns the countries whose mirror changed.
export async function syncAdminAll(db, countries, connection, { fetcher = fetch, pageSize = 1000, maxPages = 20, now = Date.now(), fullEvery = 30 * 86400000, pause = 0 } = {}) {
  const list = [...new Set(countries)].filter(c => /^[A-Z]{2}$/.test(c)).sort();
  if (!list.length) return { changed: [] };
  const changedCountries = new Set();
  const states = new Map(db.prepare(`select * from admin_sync where country in (${list.map(() => '?').join(',')})`).all(...list).map(r => [r.country, r]));
  // 1) At most one full pass per run: a new country first, then the one whose last full pass is oldest.
  const due = list.filter(c => { const s = states.get(c); return !s?.full_at || s.full_running || now - s.full_at > fullEvery; })
    .sort((a, b) => (states.get(a)?.full_at || 0) - (states.get(b)?.full_at || 0))[0];
  if (due) {
    const result = await syncAdmin(db, due, connection, { fetcher, pageSize, maxPages, now, fullEvery, pause });
    if (result.changed) changedCountries.add(due);
    if (!result.finished) return { changed: [...changedCountries], full: due, pending: true };
  }
  // 2) One shared incremental read for every country that has finished its first full pass.
  const ready = list.filter(c => db.prepare('select full_at from admin_sync where country=?').get(c)?.full_at);
  if (!ready.length) return { changed: [...changedCountries], pending: list.length > 0 };
  const shared = db.prepare("select * from admin_sync where country='*'").get();
  const key = ready.join(',');
  let cursorAt = shared?.detail === key ? shared.cursor_at : null, cursorId = shared?.detail === key ? shared.cursor_id : null;
  if (!cursorAt) {
    // A new set of countries: continue from the oldest point any of them has reached.
    const oldest = db.prepare(`select cursor_at,cursor_id from admin_sync where country in (${ready.map(() => '?').join(',')}) and cursor_at is not null
      order by cursor_at,cursor_id limit 1`).get(...ready);
    cursorAt = oldest?.cursor_at || null; cursorId = oldest?.cursor_id || null;
  }
  const get = restClient(connection, fetcher);
  let caughtUp=false;
  const passes = new Map(ready.map(c => [c, db.prepare('select pass from admin_sync where country=?').get(c)?.pass || 0]));
  let pages = 0;
  try {
    while (pages < maxPages) {
      const params = { select: 'lead_id,zeme,aktualizovano_at', zeme: `in.(${ready.join(',')})`, order: 'aktualizovano_at.asc,lead_id.asc', limit: String(pageSize) };
      if (cursorAt) params.or = `(aktualizovano_at.gt."${cursorAt}",and(aktualizovano_at.eq."${cursorAt}",lead_id.gt.${cursorId}))`;
      const page = await get('akvizice_kontakty', params);
      pages++;
      if (page.length) {
        const leads = [];
        for (let i = 0; i < page.length; i += 100) {
          const ids = page.slice(i, i + 100).map(r => r.lead_id);
          leads.push(...await get('marketing_leads', { select: 'id,email,phone,phone_norm,website,subcategory_ids,marketing_notifications,latitude,longitude', id: `in.(${ids.join(',')})` }));
        }
        const byId = new Map(leads.map(l => [l.id, l]));
        cursorAt = page.at(-1).aktualizovano_at; cursorId = page.at(-1).lead_id;
        await write(db, () => {
          const put = db.prepare(`insert into admin_leads(lead_id,country,email,phone,host,subs,marketing,updated,pass,lat,lon) values(?,?,?,?,?,?,?,?,?,?,?)
            on conflict(lead_id) do update set country=excluded.country,email=excluded.email,phone=excluded.phone,host=excluded.host,
            subs=excluded.subs,marketing=excluded.marketing,updated=excluded.updated,pass=excluded.pass,lat=excluded.lat,lon=excluded.lon`);
          for (const row of page) {
            const lead = byId.get(row.lead_id);
            if (!lead || !passes.has(row.zeme)) continue;
            const host = hostKey(lead.website);
            put.run(row.lead_id, row.zeme, emailKey(lead.email), phoneKey(lead.phone_norm || lead.phone), host && !sharedHosts.test(host) ? host : null,
              JSON.stringify(Array.isArray(lead.subcategory_ids) ? lead.subcategory_ids : []), lead.marketing_notifications === false ? 0 : 1,
              row.aktualizovano_at, passes.get(row.zeme), Number.isFinite(lead.latitude) ? lead.latitude : null, Number.isFinite(lead.longitude) ? lead.longitude : null);
            changedCountries.add(row.zeme);
          }
          db.prepare(`insert into admin_sync(country,cursor_at,cursor_id,at,status,detail) values('*',?,?,?,'running',?)
            on conflict(country) do update set cursor_at=excluded.cursor_at,cursor_id=excluded.cursor_id,at=excluded.at,status=excluded.status,detail=excluded.detail`)
            .run(cursorAt, cursorId, now, key);
        });
      }
      if (page.length < pageSize) {caughtUp=true;break;}
    }
    await write(db, () => {
      const status=caughtUp?'ready':'running';
      db.prepare(`insert into admin_sync(country,cursor_at,cursor_id,at,status,detail) values('*',?,?,?,?,?)
        on conflict(country) do update set cursor_at=excluded.cursor_at,cursor_id=excluded.cursor_id,at=excluded.at,status=excluded.status,detail=excluded.detail`)
        .run(cursorAt, cursorId, now, status, key);
      // Each country shows when it was last brought up to date.
      db.prepare(`update admin_sync set at=?,status=?,detail=null where country in (${ready.map(() => '?').join(',')}) and coalesce(full_running,0)=0`).run(now, status, ...ready);
    });
  } catch (error) {
    db.prepare(`update admin_sync set at=?,status='error',detail=? where country in (${ready.map(() => '?').join(',')})`).run(now, error.message.slice(0, 240), ...ready);
    throw error;
  }
  // Some country still waits for its first full read: the caller comes back soon instead of in an hour.
  return { changed: [...changedCountries], pages, pending: !caughtUp || ready.length < list.length };
}

// Link every catalogue business to the admin contact it already is (same e-mail, phone or website).
export async function markPlacesInAdmin(db, country) {
  const keys = new Map(),phoneOwners=new Map();
  for (const a of db.prepare('select lead_id,email,phone,host from admin_leads where country=?').iterate(country)) {
    if (a.email) keys.set('e' + a.email, a.lead_id);
    if (a.phone) phoneOwners.set(a.phone,phoneOwners.has(a.phone)?null:a);
    if (a.host) keys.set('h' + a.host, a.lead_id);
  }
  const updates = [];
  for (const p of db.prepare('select place_id,email,web_email,phone,web_phone,website,admin_lead from places where country=?').iterate(country)) {
    const host = hostKey(p.website);
    const phone=phoneOwners.get(phoneKey(p.phone)) || phoneOwners.get(phoneKey(p.web_phone));
    const matchingPhone=phone && (!host || !phone.host || host===phone.host) ? phone.lead_id : null;
    const lead = keys.get('e' + emailKey(p.email)) || keys.get('e' + emailKey(p.web_email)) ||
      (host && !sharedHosts.test(host) ? keys.get('h' + host) : null) || matchingPhone || null;
    if (lead !== p.admin_lead) updates.push([lead, p.place_id]);
  }
  for (let i = 0; i < updates.length; i += 2000) {
    await write(db, () => { const set = db.prepare('update places set admin_lead=? where place_id=?'); for (const u of updates.slice(i, i + 2000)) set.run(...u); });
  }
  return updates.length;
}

// Per subcategory and per Zrobee category: distinct admin contacts, with e-mail, with acquisition on.
export function adminCoverage(db, country, categories) {
  const groupOf = new Map(categories.map(c => [c.id, c.category]));
  const subs = new Map(), groups = new Map(), add = (map, key, a) => {
    const v = map.get(key) || { firms: 0, emails: 0, marketing: 0 };
    v.firms++; v.emails += a.email ? 1 : 0; v.marketing += a.marketing ? 1 : 0; map.set(key, v);
  };
  const totals = { firms: 0, emails: 0, marketing: 0 };
  for (const a of db.prepare('select email,marketing,subs from admin_leads where country=?').iterate(country)) {
    totals.firms++; totals.emails += a.email ? 1 : 0; totals.marketing += a.marketing ? 1 : 0;
    let ids = [];
    try { ids = JSON.parse(a.subs || '[]'); } catch { /* malformed row counts only in totals */ }
    const own = new Set();
    for (const id of ids) { if (!groupOf.has(id)) continue; add(subs, id, a); own.add(groupOf.get(id)); }
    for (const g of own) add(groups, g, a);
  }
  const sync = db.prepare('select at,full_at,status,detail from admin_sync where country=?').get(country) || null;
  return { subs, groups, totals, sync };
}
