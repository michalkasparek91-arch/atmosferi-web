import {qualifiedPlaces,qualifiedTrade,confirmedTrade,needsTradeEvidence,ambiguousCategories} from './lead-quality.mjs';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { findSiteContact } from './business-lead-web.mjs';
import { markets } from './business-lead-markets.mjs';
import { csvCell } from '../find-business-leads.mjs';
import { workDir } from './de-agency-plan.mjs';
import { adminCoverage, initAdminMirror } from './zrobee-admin.mjs';
import { initImport } from './zrobee-import.mjs';

// Zrobee business catalogue (Overture Places) kept in its own SQLite file, so long loads and
// website checks never hold the collector's plan database.
export const catalogFile = join(workDir, 'zrobee-catalog.sqlite');
// Countries whose business catalogue is loaded for Zrobee (others keep their own Zrobee sources).
// Countries the Overture catalogue can be loaded for (country-bounds.json, shared with the Python loader).
// Zrobee's home markets (CZ, SK, HU, US) come from its own catalogues, so they are not loaded here.
export const catalogCountries = Object.keys(JSON.parse(readFileSync(new URL('../country-bounds.json', import.meta.url), 'utf8')).bounds)
  .filter(country => !['CZ', 'SK', 'HU', 'US'].includes(country));
// Countries whose Zrobee admin contacts the panel mirrors: the catalogue countries plus the home markets,
// which have no Overture catalogue here (their businesses come from Firmy.cz, Azet and the Hungarian catalogues).
export const adminCountries = [...new Set(['CZ', 'SK', 'HU', ...catalogCountries])];
const fold = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// busy: how long one statement waits for another writer; the panel's own connection keeps it short.
// reader: a second connection (a worker thread) that must not reset the web checks the panel has in flight.
// autocheckpoint: false leaves folding the write-ahead log into the file to someone else (the panel's
// catalogue thread). With a big log, a commit on the panel's own connection would otherwise copy
// gigabytes on the spot and freeze the panel for tens of seconds.
export function openZrobeeCatalog(file = catalogFile, { busy = 5000, reader = false, autocheckpoint = true } = {}) {
  const db = new DatabaseSync(file);
  if (!autocheckpoint) db.exec('pragma wal_autocheckpoint=0');
  if (reader) { db.exec(`pragma busy_timeout=${Number(busy)}`); return db; }
  // The catalogue loader may be writing a large country right now: wait for it rather than fail to start.
  for (let attempt = 0; ; attempt++) {
    try { setupCatalog(db, busy); break; }
    catch (error) { if (!/locked|busy/i.test(error.message) || attempt >= 12) throw error; }
  }
  return db;
}
function setupCatalog(db, busy = 5000) {
  db.exec(`pragma busy_timeout=${Number(busy)}; pragma journal_mode=WAL; pragma journal_size_limit=268435456;
    create table if not exists places(place_id text primary key, country text not null, service text not null, category text,
      name text, email text, phone text, website text, city text, postcode text, street text, lat real, lon real,
      datasets text, confidence real, release text, seen integer not null default 1,
      web_status text, web_email text, web_phone text, web_services text, web_source text, checked_at integer);
    create index if not exists places_country_service on places(country, service);
    create index if not exists places_queue on places(web_status, country);
    create index if not exists places_website on places(website);
    create table if not exists loads(country text primary key, release text, rows integer, loaded_at integer);
`);
  initAdminMirror(db);
  initImport(db);
}

// Subcategories a business names on its own website, matched by Zrobee's reviewed phrases.
export function serviceMatcher(categories) {
  const entries = categories.map(c => ({ id: c.id, phrases: [...new Set((c.phrases || []).map(fold).filter(p => p.length >= 5))] }))
    .filter(e => e.phrases.length);
  return text => {
    const folded = fold(text);
    return entries.filter(e => e.phrases.some(p => folded.includes(p))).map(e => e.id);
  };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function write(db, apply) {
  for (let attempt = 0; ; attempt++) {
    try {
      db.exec('begin immediate');
      try { const result = apply(); db.exec('commit'); return result; } catch (error) { db.exec('rollback'); throw error; }
    } catch (error) {
      if (!/locked|busy/i.test(error.message) || attempt >= 8) throw error;
      await sleep(1500 + attempt * 1000);
    }
  }
}

const socialHost = /(?:^|\.)(?:facebook|instagram|youtube|youtu|tiktok|linkedin|twitter|x|pinterest|google|goo|linktr|wa)\.(?:com|be|gl|ee|me)$/i;
// Visit websites of catalogue businesses: published e-mail/phone and the services they list.
// Businesses without an e-mail go first; no database access while pages load.
const nextCountry=new WeakMap();
export async function enrichCatalogBatch(db, { countries, categories, limit = 6, crawl = findSiteContact, timeout = 120000 } = {}) {
  if (!countries.length) return 0;
  const offset=(nextCountry.get(db)||0)%countries.length;
  const ordered=[...countries.slice(offset),...countries.slice(0,offset)];
  nextCountry.set(db,offset+1);
  const claimedAt=Date.now();
  const candidates = (() => {
    // Countries take turns, so a small market is not stuck behind Germany's hundreds of thousands of sites.
    const next = db.prepare(`select * from places where web_status is null and website is not null and country=?
      order by (email is null) desc, confidence desc limit ?`);
    // Spend one slot per batch on older ambiguous records which predate the evidence check.
    const recheck=db.prepare(`select * from places where country=? and category in (${ambiguousCategories})
      and web_services is null and web_status in ('email','phoneOnly','noContact') and website is not null and not coalesce(${qualifiedTrade},0) limit 1`);
    const abandoned=db.prepare("select * from places where country=? and web_status='running' and (checked_at is null or checked_at<?) limit 1");
    const picked = [];
    for(const country of ordered){
      const legacy=abandoned.get(country,claimedAt-Math.max(timeout*2,600000)) || recheck.get(country);
      if(legacy){picked.push(legacy);break;}
    }
    const lists=ordered.map(country=>next.all(country,limit));
    for (let i = 0; picked.length < limit && lists.some(list => list[i]); i++) for (const list of lists) if (list[i] && picked.length < limit) picked.push(list[i]);
    return picked;
  })();
  if(!candidates.length)return 0;
  const rows=await write(db,()=>{
    const claim=db.prepare("update places set web_status='running',checked_at=? where place_id=? and web_status is ? and checked_at is ?");
    return candidates.filter(r=>claim.run(claimedAt,r.place_id,r.web_status,r.checked_at).changes);
  });
  if (!rows.length) return 0;
  const match = serviceMatcher(categories);
  const byId=new Map(categories.map(c=>[c.id,c]));
  const results = await Promise.all(rows.map(async row => {
    let url;
    try { url = new URL(/^https?:\/\//i.test(row.website) ? row.website : 'https://' + row.website); }
    catch { return [row, 'invalid', null]; }
    // A social profile or a marketplace page is not the business's own site.
    if (socialHost.test(url.hostname)) return [row, 'social', null];
    const site = { url, country: row.country, type: 'zrobee', targetCity: row.city || '', searchTerm: '', title: row.name || '',
      contactPaths: markets[row.country]?.[4] || ['/kontakt', '/impressum'], trustCatalog: true };
    let timer;
    try {
      const lead = await Promise.race([crawl(site, { classify: () => ({ term: '' }) }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeout); })]);
      const services = match(site.siteText || '').filter(id => id !== row.service);
      if(confirmedTrade(row,site.offerText,byId.get(row.service)))services.push(row.service);
      return [row, site.webOutcome || (lead?.email ? 'email' : lead ? 'phoneOnly' : 'noContact'), lead, services];
    } catch (error) {
      return [row, error.message === 'timeout' ? 'timeout' : 'error', null];
    } finally { clearTimeout(timer); }
  }));
  await write(db, () => {
    const save = db.prepare(`update places set web_status=?, web_email=?, web_phone=?, web_services=?, web_source=?, checked_at=? where place_id=? and web_status='running' and checked_at=? and website is ? and service=?`);
    // Branches of one chain share a website: one visit answers for all of them.
    const same = db.prepare(`update places set web_status=?, web_email=?, web_phone=?, web_source=?, checked_at=? where website=? and web_status is null and place_id<>?`);
    for (const [row, status, lead, services] of results) {
      const previous=row.web_status!==null && status!=='identity';
      const email=lead?.email?.value || (previous?row.web_email:null);
      const phone=lead?.phone?.value || (previous?row.web_phone:null);
      const source=lead?.email?.source || (email?row.web_source:lead?.phone?.source) || (previous?row.web_source:null);
      const tags=services && (services.length || previous || needsTradeEvidence(row))?JSON.stringify(services):previous?row.web_services:null;
      const saved=save.run(status,email,phone,tags,source,Date.now(),row.place_id,claimedAt,row.website,row.service);
      if(!saved.changes)continue;
      same.run(status, lead?.email?.value ?? null, lead?.phone?.value ?? null, lead?.email?.source || lead?.phone?.source || null, Date.now(), row.website, row.place_id);
    }
  });
  return rows.length;
}

// Coverage of the Zrobee subcategories in one country, from the catalogue, websites and search results.
// Coverage per subcategory in two layers: what the Zrobee admin already holds (green) and the same plus
// businesses downloaded here that the admin does not have yet (orange).
export function catalogCoverage(db, country, categories, searchCounts = new Map(), admin = adminCoverage(db, country, categories)) {
  const anchors = new Map(db.prepare(`select service, count(*) places, sum(coalesce(email, web_email) is not null) emails,
      sum(admin_lead is null) newPlaces, sum(admin_lead is null and coalesce(email, web_email) is not null) newEmails,
      sum(phone is not null or web_phone is not null) phones, sum(website is not null) websites, sum(web_email is not null and email is null) webEmails,
      sum(web_status is not null and web_status<>'running') checked from ${qualifiedPlaces} where country=? group by service`).all(country)
    .map(r => [r.service, r]));
  const fromWeb = new Map(db.prepare(`select j.value service, count(*) n from ${qualifiedPlaces} p, json_each(p.web_services) j
      where p.country=? and j.value<>p.service and p.web_services is not null and p.admin_lead is null group by j.value`).all(country).map(r => [r.service, r.n]));
  const zero = { firms: 0, emails: 0, marketing: 0 };
  const groups = new Map();
  for (const c of categories) {
    const a = anchors.get(c.id) || {}, inAdmin = admin.subs.get(c.id) || zero;
    const sub = { id: c.id, name: c.name, label: c.label, places: a.places || 0, emails: a.emails || 0, phones: a.phones || 0,
      newPlaces: a.newPlaces || 0, newEmails: a.newEmails || 0, admin: inAdmin,
      fromWeb: fromWeb.get(c.id) || 0, fromSearch: searchCounts.get(c.id) || 0 };
    sub.adminCovered = inAdmin.firms > 0;
    sub.covered = Boolean(sub.adminCovered || sub.newPlaces || sub.fromWeb || sub.fromSearch);
    if (!groups.has(c.category)) groups.set(c.category, { name: c.category, subcategories: [], places: 0, emails: 0, newPlaces: 0, newEmails: 0,
      websites: 0, checked: 0, admin: admin.groups.get(c.category) || zero });
    const g = groups.get(c.category);
    g.subcategories.push(sub);
    g.places += sub.places; g.emails += sub.emails; g.newPlaces += sub.newPlaces; g.newEmails += sub.newEmails;
    g.websites += a.websites || 0; g.checked += a.checked || 0;
  }
  const list = [...groups.values()].map(g => ({ ...g, covered: g.subcategories.filter(s => s.covered).length,
      adminCovered: g.subcategories.filter(s => s.adminCovered).length, total: g.subcategories.length,
      firms: g.admin.firms + g.newPlaces, contacts: g.admin.emails + g.newEmails }))
    .sort((a, b) => b.firms - a.firms);
  const totals=Object.fromEntries(['places','emails','phones','websites','checked','webEmails','newPlaces','newEmails']
    .map(key=>[key,[...anchors.values()].reduce((sum,row)=>sum+(row[key]||0),0)]));
  const load = db.prepare('select release, rows, loaded_at from loads where country=?').get(country) || null;
  return { groups: list, covered: list.reduce((n, g) => n + g.covered, 0), adminCovered: list.reduce((n, g) => n + g.adminCovered, 0),
    total: categories.length, totals, load, admin: { ...admin.totals, sync: admin.sync } };
}

export function catalogPlaces(db, { country, service, services, query, limit = 300 }) {
  const filters = ['country=?'], params = [country];
  if (service) { filters.push(`(service=? or exists (select 1 from json_each(places.web_services) where value=?))`); params.push(service, service); }
  else if (services?.length) { filters.push(`service in (${services.map(() => '?').join(',')})`); params.push(...services); }
  if (query) { filters.push('(name like ? or email like ? or web_email like ? or website like ? or city like ?)'); params.push(...Array(5).fill('%' + query.replace(/[%_]/g, '') + '%')); }
  return db.prepare(`select * from ${qualifiedPlaces} as places where ${filters.join(' and ')} order by (coalesce(email, web_email) is not null) desc, confidence desc limit ?`)
    .all(...params, Math.min(1000, limit));
}

// One CSV row per business; the anchor subcategory first, services from its website in a separate column.
export function* catalogCsv(db, country, categories, { group } = {}) {
  const byId = new Map(categories.map(c => [c.id, c]));
  const ids = group ? categories.filter(c => c.category === group).map(c => c.id) : null;
  yield '﻿' + ['ID podkategorie', 'Kategorie', 'Podkategorie', 'Další podkategorie z webu', 'Firma', 'E-mail', 'Telefon', 'Web', 'Město', 'PSČ',
    'Adresa', 'Země', 'Zdroj', 'Zdroj e-mailu', 'Spolehlivost katalogu','Kontrola kontaktu'].map(csvCell).join(';') + '\r\n';
  const filter = ids ? ` and service in (${ids.map(() => '?').join(',')})` : '';
  const rows = db.prepare(`select * from ${qualifiedPlaces} where country=? and (coalesce(email, web_email) is not null or phone is not null or web_phone is not null)${filter}
    order by service, name`).iterate(country, ...(ids || []));
  let buffer = '';
  for (const r of rows) {
    const c = byId.get(r.service);
    const extra = r.web_services ? JSON.parse(r.web_services).filter(id=>id!==r.service).map(id => byId.get(id)?.name).filter(Boolean).join(', ') : '';
    buffer += [r.service, c?.category, c?.name, extra, r.name, r.email || r.web_email, r.phone || r.web_phone, r.website, r.city, r.postcode,
      r.street, r.country, 'Overture Places (' + (r.datasets || '') + ')', r.email ? 'katalog' : r.web_source, r.confidence,''].map(csvCell).join(';') + '\r\n';
    if (buffer.length > 65536) { yield buffer; buffer = ''; }
  }
  if (buffer) yield buffer;
}

// Subcategories still without any business in a country, for the gap search.
export function gapServices(coverage) {
  return coverage.groups.flatMap(g => g.subcategories.filter(s => !s.covered).map(s => s.id));
}
