import {qualifiedPlaces,dialKey} from './lead-quality.mjs';
import { authHeaders,hostKey } from './zrobee-admin.mjs';
// Nightly import of catalogue businesses with an e-mail into the Zrobee admin (Austria).
// Server side: public.commit_katalog_firem(země, řádky) (zrobee migrace 20261201030000; Rakousko i přes starší commit_katalog_firem_at). Acquisition is
// switched on there by the admin's own trigger for public sources.

// Markets Zrobee runs natively for Overture (source overture_places_<země>); others need a Zrobee market first.
export const importCountries = ['AT', 'RS'];
const batchSize = 25;
const defaults = { on: true, cap: 300, hour: 2 };

export function initImport(db) {
  db.exec(`create table if not exists imports(place_id text primary key, country text not null, at integer not null, status text not null,
      lead_id text, email text, detail text);
    create table if not exists import_runs(id integer primary key, country text not null, started integer not null, finished integer,
      trigger text, sent integer default 0, inserted integer default 0, merged integer default 0, skipped integer default 0, failed integer default 0,
      error text, reasons text);
    create table if not exists import_settings(key text primary key, value text not null);`);
}

export function importSettings(db) {
  const row = db.prepare("select value from import_settings where key='settings'").get();
  try { return { ...defaults, ...(row ? JSON.parse(row.value) : {}) }; } catch { return { ...defaults }; }
}
export function setImportSettings(db, patch) {
  const next = { ...importSettings(db) };
  if (typeof patch.on === 'boolean') next.on = patch.on;
  if (Number.isInteger(patch.cap) && patch.cap >= 25 && patch.cap <= 2000) next.cap = patch.cap;
  if (Number.isInteger(patch.hour) && patch.hour >= 0 && patch.hour <= 23) next.hour = patch.hour;
  db.prepare("insert into import_settings values('settings',?) on conflict(key) do update set value=excluded.value").run(JSON.stringify(next));
  return next;
}

// Check cross-domain telephone reuse once per country, outside the write transaction.
const phoneAudit=new WeakMap();
function sharedPhones(db,country,refresh=false){
  let countries=phoneAudit.get(db);
  if(!countries){countries=new Map();phoneAudit.set(db,countries);db.function('zrobee_phone_key',dialKey);}
  const cached=countries.get(country);
  if(!refresh && cached && Date.now()-cached.at<300000)return cached.json;
  const owners=new Map(),shared=new Set();
  for(const row of db.prepare("select coalesce(nullif(phone,''),web_phone) phone,website from places where country=? and website is not null and (phone is not null or web_phone is not null)").iterate(country)){
    const key=dialKey(row.phone,country),host=hostKey(row.website);
    if(!key || !host)continue;
    if(owners.has(key) && owners.get(key)!==host)shared.add(key);
    else owners.set(key,host);
  }
  const json=JSON.stringify([...shared]);countries.set(country,{at:Date.now(),json,count:shared.size});return json;
}

const candidateSql = `from ${qualifiedPlaces} p left join admin_leads a on a.lead_id=p.admin_lead left join imports i on i.place_id=p.place_id
  where p.country=? and (coalesce(p.phone,p.web_phone,'')='' or zrobee_phone_key(coalesce(nullif(p.phone,''),p.web_phone),p.country) not in (select value from json_each(?))) and coalesce(p.email, p.web_email) is not null and (p.admin_lead is null or a.email is null)
    and (i.place_id is null or (i.status='failed' and i.at<?) or (i.status='skipped' and i.email is not coalesce(p.email, p.web_email)))`;

// Businesses the admin does not have yet, then admin contacts that only lack the e-mail we found.
export function importCandidates(db, country, limit, now = Date.now()) {
  const disputed=sharedPhones(db,country);
  return db.prepare(`select p.* ${candidateSql} order by p.admin_lead is not null, p.email is null, p.confidence desc, p.place_id limit ?`)
    .all(country, disputed, now - 20 * 3600000, limit);
}
export function pendingCount(db, country, now = Date.now()) {
  const disputed=sharedPhones(db,country);
  return db.prepare(`select count(*) n ${candidateSql}`).get(country, disputed, now - 20 * 3600000).n;
}

export function importRow(p) {
  let web = [];
  try { web = JSON.parse(p.web_services || '[]').filter(id => id !== p.service); } catch { /* none */ }
  return {
    place_id: p.place_id, name: p.name, email: p.email || p.web_email,
    email_source: p.email ? 'katalog' : /^https?:\/\/\S+$/.test(p.web_source || '') ? p.web_source : null,
    phone: p.phone || p.web_phone || null, website: p.website || null, city: p.city || null, postcode: p.postcode || null, street: p.street || null,
    // The business's own map point from Overture: Zrobee matches professionals to jobs by distance.
    lat: Number.isFinite(p.lat) ? p.lat : null, lon: Number.isFinite(p.lon) ? p.lon : null,
    category: p.category || null, anchor_ids: [p.service], web_ids: web.length <= 3 ? web : [], lead_id: p.admin_lead || null,
  };
}

async function callRpc({ url, key }, rows, fetcher, country = 'AT') {
  // The multi-market function first; Austria still works through the older one until that migration is in.
  const attempts = [['commit_katalog_firem', { p_zeme: country, p_rows: rows }], ...(country === 'AT' ? [['commit_katalog_firem_at', { p_rows: rows }]] : [])];
  for (const [fn, payload] of attempts) {
    const response = await fetcher(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { ...authHeaders(key), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload) });
    const text = await response.text();
    if (response.ok) return JSON.parse(text);
    let body = {};
    try { body = JSON.parse(text); } catch { /* plain text */ }
    if (response.status === 404 || body.code === 'PGRST202') continue;
    throw new Error(`Import do adminu HTTP ${response.status}${body.message ? ': ' + String(body.message).slice(0, 160) : ''}`);
  }
  throw Object.assign(new Error('V adminu ještě není nasazená migrace pro import (commit_katalog_firem, 20261201030000).'), { missing: true });
}

export function lastRun(db, country) {
  return db.prepare('select * from import_runs where country=? order by id desc limit 1').get(country) || null;
}

const localDay = t => new Date(t).toLocaleDateString('sv');
// Due once a day after the configured hour. A failed night run is retried after an hour
// (after six hours while the admin migration is still missing).
export function importDue(db, country, now = Date.now()) {
  const settings = importSettings(db);
  if (!settings.on) return false;
  const last = db.prepare("select * from import_runs where country=? and trigger='night' order by id desc limit 1").get(country);
  if (last?.error) return now - last.started > (/migrace/.test(last.error) ? 6 : 1) * 3600000;
  if (new Date(now).getHours() < settings.hour) return false;
  return !last || localDay(last.started) !== localDay(now);
}

// Gentle on the admin database: a pause between batches, and the run stops early when one batch takes
// longer than slowMs (the admin is busy; the rest goes tomorrow night or on the next manual run).
export async function runImport(db, country, connection, { trigger = 'night', cap = importSettings(db).cap, fetcher = fetch, now = () => Date.now(),
  pause = 1500, slowMs = 10000, wait = ms => new Promise(r => setTimeout(r, ms)), batch = batchSize } = {}) {
  const run = Number(db.prepare('insert into import_runs(country,started,trigger) values(?,?,?)').run(country, now(), trigger).lastInsertRowid);
  const totals = { sent: 0, inserted: 0, merged: 0, skipped: 0, failed: 0 }, reasons = {};
  let error = null;
  const record = db.prepare(`insert into imports(place_id,country,at,status,lead_id,email,detail) values(?,?,?,?,?,?,?)
    on conflict(place_id) do update set at=excluded.at,status=excluded.status,lead_id=coalesce(excluded.lead_id,imports.lead_id),email=excluded.email,detail=excluded.detail`);
  try {
    sharedPhones(db,country,true);
    while (totals.sent < cap) {
      const places = importCandidates(db, country, Math.min(batch, cap - totals.sent), now());
      if (!places.length) break;
      const rows = places.map(importRow);
      const started = Date.now();
      const results = await callRpc(connection, rows, fetcher, country);
      const took = Date.now() - started;
      db.exec('begin');
      try {
        places.forEach((p, i) => {
          const r = results.find(x => x.lead_index === i + 1) || { status: 'failed', error_message: 'Bez odpovědi' };
          const status = ['inserted', 'merged', 'skipped'].includes(r.status) ? r.status : 'failed';
          totals[status]++;
          if (r.error_message) reasons[r.error_message] = (reasons[r.error_message] || 0) + 1;
          record.run(p.place_id, country, now(), status, r.lead_id || null, rows[i].email, r.error_message || null);
          // Linked right away so the coverage turns green before the next admin sync.
          if (r.lead_id && status !== 'skipped' && status !== 'failed') db.prepare('update places set admin_lead=? where place_id=?').run(r.lead_id, p.place_id);
        });
        db.exec('commit');
      } catch (e) { db.exec('rollback'); throw e; }
      totals.sent += places.length;
      if (took > slowMs) { reasons['Admin odpovídal pomalu, zbytek příště'] = 1; break; }
      if (totals.sent < cap) await wait(pause);
    }
  } catch (e) { error = e.message; }
  db.prepare(`update import_runs set finished=?,sent=?,inserted=?,merged=?,skipped=?,failed=?,error=?,reasons=? where id=?`)
    .run(now(), totals.sent, totals.inserted, totals.merged, totals.skipped, totals.failed, error, JSON.stringify(reasons), run);
  return { ...totals, error, reasons };
}

export function importState(db, country, connected) {
  const settings = importSettings(db), run = lastRun(db, country);
  const done = db.prepare(`select sum(status='inserted') inserted, sum(status='merged') merged from imports where country=?`).get(country);
  let reasons = {};
  try { reasons = JSON.parse(run?.reasons || '{}'); } catch { /* none */ }
  return { settings, connected, pending: pendingCount(db, country), sharedPhones:phoneAudit.get(db)?.get(country)?.count||0, inserted: done.inserted || 0, merged: done.merged || 0,
    last: run && { ...run, reasons } };
}
