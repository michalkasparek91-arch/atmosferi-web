import {qualifiedSearch} from './lead-quality.mjs';
// Talking to the Zrobee admin also runs here: its timeouts must not fire just because the panel's main
// thread was busy for a while (that is what made the key check and the sync fail with "aborted due to timeout").
// Long writes to the Zrobee catalogue run here, in their own thread with their own connection, so the
// panel keeps answering meanwhile: linking every place of a country to the admin leads (millions of rows
// for Germany) and shortening the catalogue's write-ahead log.
import { parentPort } from 'node:worker_threads';
import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { workDir } from './de-agency-plan.mjs';
import { openZrobeeCatalog, catalogPlaces, catalogFile } from './zrobee-catalog.mjs';
import { adminProgress, markPlacesInAdmin, resolveAdminConnection, storeAdminKey, syncAdminAll } from './zrobee-admin.mjs';
import { runImport, importCandidates, importRow } from './zrobee-import.mjs';
import { geoAggregate, geoService, geoGapPlan } from './zrobee-geo.mjs';
import { sendAlert } from './panel-alerts.mjs';

let db;
// This thread sets the catalogue's schema up (the panel's own connection only reads) and may wait long for
// locks: the catalogue loader writes whole countries, and waiting here blocks nobody.
const open = () => db ??= openZrobeeCatalog(undefined, { busy: 30000 });
const placeRows = new Map();

async function link(d, country, force) {
  const rows = d.prepare('select (select count(*) from places where country=?) n,(select count(*) from places where country=? and web_email is not null) w').get(country, country);
  const key = rows.n + ':' + rows.w;
  if (!force && placeRows.get(country) === key) return null;
  const linked = await markPlacesInAdmin(d, country);
  placeRows.set(country, key);
  return linked;
}

// Territory view: one pass over a country's places and admin contacts, kept for 15 minutes.
const geoCache = new Map();
// Firms found by search in that country, per subcategory and town (plan.sqlite, read-only).
let plan;
function searchFinds(country) {
  try {
    plan ??= new DatabaseSync(join(workDir, 'plan.sqlite'), { readOnly: true });
    return plan.prepare(`select r.service, r.city, count(*) n from ${qualifiedSearch} r join scraper_profiles p on p.id=r.profile
      where json_extract(p.config,'$.country')=? and json_extract(p.config,'$.project') is null and r.city is not null group by r.service, r.city`).all(country);
  } catch { return []; }
}
function geo(country, categories, fresh) {
  const cached = geoCache.get(country);
  if (cached && !fresh && Date.now() - cached.at < 15 * 60000) return cached.aggregate;
  const aggregate = geoAggregate(open(), country, categories, searchFinds(country));
  geoCache.set(country, { at: Date.now(), aggregate });
  return aggregate;
}

const ops = {
  // Right after the panel starts: open the catalogue and set its schema up here, not on the panel's thread.
  ready() { open(); return true; },
  adminProgress() { return adminProgress(open()); },
  // How many catalogue websites still wait for their first visit (panel health).
  queue() { return { websites: open().prepare('select count(*) n from places where web_status is null and website is not null').get().n }; },
  async alert({ repo, kind, predmet, text }) {
    const connection = await resolveAdminConnection(repo).catch(() => null);
    return sendAlert(workDir, connection, kind, predmet, text);
  },
  // The next firms the night import would send, exactly as they would go (no request to the admin).
  importPreview({ country, limit = 10 }) { return importCandidates(open(), country, limit).map(importRow); },
  // A consistent copy of a database file while the panel keeps working (read-only connection, VACUUM INTO).
  backup({ source, target }) {
    const d = new DatabaseSync(source, { readOnly: true });
    try { d.exec('pragma busy_timeout=10000'); d.prepare('vacuum into ?').run(target); } finally { d.close(); }
    return statSync(target).size;
  },
  places(args) { return catalogPlaces(open(), args); },
  geo({ country, categories, fresh }) { return geo(country, categories, fresh)?.out ?? null; },
  gapPlan({ country, categories, threshold, perService }) { const a = geo(country, categories, true); return a ? geoGapPlan(open(), a, categories, { threshold, perService }) : []; },
  geoService({ country, categories, service }) { const a = geo(country, categories); return a ? geoService(a, service) : null; },
  storeKey({ key }) { return storeAdminKey(key); },
  // One request for all countries (a full re-read of one country at a time, monthly), then the links.
  async syncAll({ repo, countries }) {
    const d = open(), connection = await resolveAdminConnection(repo);
    if (!connection) return { connected: false };
    let changed = [], pending = false, error = null;
    try { ({ changed, pending = false } = await syncAdminAll(d, countries, connection, { pause: 300 })); } catch (e) { error = e.message; }
    const linked = {};
    const ready=d.prepare("select 1 from admin_sync where country=? and status='ready' and full_at is not null");
    for (const country of countries)if(!error && ready.get(country))linked[country] = await link(d, country, changed.includes(country));
    return { connected: true, changed, linked, pending, error };
  },
  async import({ repo, country, trigger }) {
    const connection = await resolveAdminConnection(repo);
    if (!connection) throw new Error('Chybí připojení k adminu Zrobee.');
    return runImport(open(), country, connection, { trigger });
  },
  // Link places to admin leads again when the admin mirror or the catalogue's contacts changed.
  mark({ country, force }) { return link(open(), country, force); },
  // A huge write-ahead log slows every read of the catalogue: fold it back into the database file.
  // Tries a few times: a reader holding an old snapshot blocks the final truncation, not the copying.
  async checkpoint() {
    let result;
    const d = open();
    // Short waits for readers here: the long lock wait of this connection would hold up the quick reads.
    d.exec('pragma busy_timeout=2000');
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        result = d.prepare('pragma wal_checkpoint(TRUNCATE)').get();
        if (!result.busy) break;
        await new Promise(r => setTimeout(r, 15000));
      }
    } finally { d.exec('pragma busy_timeout=30000'); }
    let wal = 0; try { wal = statSync(catalogFile + '-wal').size; } catch { /* no log */ }
    return { ...result, wal };
  },
};

// Writes and admin calls one at a time, in arrival order. Quick reads (a list of firms, the territory
// map) do not queue behind a long admin sync: they run synchronously between its network waits.
const immediate = new Set(['adminProgress','places', 'geo', 'geoService', 'importPreview']);
let chain = Promise.resolve();
parentPort.on('message', ({ id, op, args }) => {
  if (immediate.has(op)) {
    try { parentPort.postMessage({ id, result: ops[op](args) }); }
    catch (error) { parentPort.postMessage({ id, error: error.message }); }
    return;
  }
  chain = chain.then(async () => {
    try { parentPort.postMessage({ id, result: await ops[op](args) }); }
    catch (error) { parentPort.postMessage({ id, error: error.message }); }
  });
});
