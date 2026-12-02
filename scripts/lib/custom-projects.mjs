import {qualifiedSearch} from './lead-quality.mjs';
// Projects created from the dashboard wizard ("+" next to Atmosferi/Zrobee). Each project collects
// businesses of its chosen trades (obory) in its countries: Overture Places catalogue, e-mails from the
// businesses' own websites, optional search engines, CSV, and an optional nightly import into the
// project's own Supabase admin. Everything per project lives in projects/<slug>.sqlite next to plan.sqlite.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { workDir } from './de-agency-plan.mjs';
import { markets } from './business-lead-markets.mjs';
import { openZrobeeCatalog } from './zrobee-catalog.mjs';
import { authHeaders } from './zrobee-admin.mjs';
import { initImport, importSettings, setImportSettings } from './zrobee-import.mjs';
import { csvCell } from '../find-business-leads.mjs';

const exec = promisify(execFile);
export const projectDir = join(workDir, 'projects');
export const projectCountries = Object.keys(markets);
const reserved = new Set(['atmosferi', 'zrobee', 'new', 'api', 'export']);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function initProjects(db) {
  db.exec(`create table if not exists custom_projects(slug text primary key, name text not null, created integer not null, config text not null)`);
}

export function slugify(name) {
  const base = fold(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'projekt';
  return reserved.has(base) ? base + '-1' : base;
}

export function listProjects(db) {
  return db.prepare('select * from custom_projects order by created').all().map(r => ({ slug: r.slug, name: r.name, created: r.created, ...JSON.parse(r.config) }));
}
export function getProject(db, slug) {
  const r = db.prepare('select * from custom_projects where slug=?').get(slug);
  return r ? { slug: r.slug, name: r.name, created: r.created, ...JSON.parse(r.config) } : null;
}
function saveConfig(db, p) {
  const { slug, name, created, ...config } = p;
  db.prepare('update custom_projects set name=?, config=? where slug=?').run(name, JSON.stringify(config), slug);
}

// ---------- catalogue categories for the wizard ----------
let categoryData;
export function catalogCategories() {
  categoryData ??= JSON.parse(readFileSync(new URL('../overture-categories.json', import.meta.url), 'utf8')).categories
    .map(c => ({ ...c, key: fold(c.cs + ' ' + c.en + ' ' + c.id) }));
  return categoryData;
}
// Czech or English words; every word must appear (prefix of a word in the names), best known first.
export function searchCategories(query, limit = 30) {
  const words = fold(query).split(/[^a-z0-9]+/).filter(w => w.length >= 2);
  const all = catalogCategories();
  if (!words.length) return [];
  const scored = [];
  for (const c of all) {
    const tokens = c.key.split(/[^a-z0-9]+/);
    if (!words.every(w => tokens.some(t => t.startsWith(w)))) continue;
    const exact = words.every(w => tokens.includes(w)) ? 1 : 0;
    scored.push([exact, c.n, c]);
  }
  return scored.sort((a, b) => b[0] - a[0] || b[1] - a[1]).slice(0, limit).map(([, , c]) => ({ id: c.id, en: c.en, cs: c.cs, n: c.n }));
}

// ---------- create / change ----------
function cleanList(list, max, len = 80) {
  return [...new Set((Array.isArray(list) ? list : []).map(v => String(v).trim()).filter(Boolean).map(v => v.slice(0, len)))].slice(0, max);
}
export function validateProject(input) {
  const name = String(input.name || '').trim().slice(0, 60);
  if (name.length < 2) fail('Projekt potřebuje název.');
  const countries = cleanList(input.countries, 10).filter(c => projectCountries.includes(c));
  if (!countries.length) fail('Vyber aspoň jednu zemi.');
  const known = new Set(catalogCategories().map(c => c.id));
  const obory = (Array.isArray(input.obory) ? input.obory : []).slice(0, 40).map((o, i) => ({
    id: 'o' + (i + 1), name: String(o.name || '').trim().slice(0, 60),
    categories: cleanList(o.categories, 12).filter(c => known.has(c)),
    words: cleanList(o.words, 12, 60), terms: cleanList(o.terms, 6, 60),
  })).filter(o => o.name && (o.categories.length || o.terms.length));
  if (!obory.length) fail('Přidej aspoň jeden obor s kategorií z katalogu nebo hledaným výrazem.');
  const search = { on: Boolean(input.search?.on), cities: Math.min(30, Math.max(3, Number(input.search?.cities) || 10)) };
  if (search.on && !obory.some(o => o.terms.length)) fail('Pro vyhledávače doplň u oborů hledané výrazy.');
  const d = input.destination || {};
  let destination = { kind: 'csv' };
  if (d.kind === 'admin') {
    const url = String(d.url || '').trim().replace(/\/+$/, '');
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) fail('Adresa adminu musí být https://<projekt>.supabase.co.');
    const table = String(d.table || '');
    if (!/^[a-z_][a-z0-9_]{0,62}$/i.test(table)) fail('Vyber tabulku v adminu.');
    const columns = {};
    for (const field of ['company', 'email', 'phone', 'website', 'city', 'country', 'category', 'source'])
      if (d.columns?.[field]) { if (!/^[a-z_][a-z0-9_]{0,62}$/i.test(d.columns[field])) fail('Neplatný sloupec.'); columns[field] = d.columns[field]; }
    if (!columns.email || !columns.company) fail('Mapuj aspoň firmu a e-mail.');
    destination = { kind: 'admin', url, table, columns, sourceValue: String(d.sourceValue || 'sber-kontaktu').slice(0, 60),
      cap: Math.min(2000, Math.max(25, Number(d.cap) || 300)), hour: Math.min(23, Math.max(0, Number.isInteger(d.hour) ? d.hour : 2)) };
  }
  return { name, countries, obory, search, destination };
}

export async function createProject(db, input, { storeKey = storeProjectKey } = {}) {
  const config = validateProject(input);
  let slug = slugify(config.name), n = 1;
  while (db.prepare('select 1 from custom_projects where slug=?').get(slug)) slug = slugify(config.name).slice(0, 29) + '-' + (++n);
  if (config.destination.kind === 'admin') {
    const key = String(input.destination.key || '').trim();
    await checkAdmin(config.destination, key);
    await storeKey(slug, key);
  }
  db.prepare('insert into custom_projects values(?,?,?,?)').run(slug, config.name, Date.now(),
    JSON.stringify({ on: true, countries: config.countries, obory: config.obory, search: config.search, destination: config.destination }));
  const project = getProject(db, slug);
  const pdb = openProjectDb(project);
  try {
    if (config.destination.kind === 'admin') setImportSettings(pdb, { on: true, cap: config.destination.cap, hour: config.destination.hour });
  } finally { pdb.close(); }
  return project;
}

export function updateProject(db, slug, body) {
  const p = getProject(db, slug);
  if (!p) fail('Projekt neexistuje.', 404);
  if (body.on !== undefined) { if (typeof body.on !== 'boolean') fail('Neplatný stav projektu.'); p.on = body.on; }
  if (body.countries !== undefined) {
    const list = cleanList(body.countries, 10);
    if (!list.length || !list.every(c => projectCountries.includes(c))) fail('Neplatný výběr zemí.');
    p.countries = list;
  }
  saveConfig(db, p);
  return p;
}

export function deleteProject(db, slug) {
  if (!db.prepare('delete from custom_projects where slug=?').run(slug).changes) fail('Projekt neexistuje.', 404);
  db.prepare("delete from scraper_tasks where profile in (select id from scraper_profiles where json_extract(config,'$.project')=?)").run(slug);
  db.prepare("update scraper_profiles set enabled=0 where json_extract(config,'$.project')=?").run(slug);
}

// ---------- per-project catalogue ----------
export const projectFile = slug => join(projectDir, slug + '.sqlite');
export const mapFile = slug => join(projectDir, slug + '-map.json');
export function openProjectDb(project) {
  mkdirSync(projectDir, { recursive: true });
  const db = openZrobeeCatalog(projectFile(project.slug));
  initImport(db);
  return db;
}
// Trades as the catalogue code sees them: one group per trade.
export const projectCategories = p => p.obory.map(o => ({ id: o.id, name: o.name, category: o.name, label: o.name, labels: {},
  phrases: o.words.map(w => fold(w)).filter(w => w.length >= 5) }));
export function writeMap(project) {
  mkdirSync(projectDir, { recursive: true });
  const map = {};
  for (const o of project.obory) for (const c of o.categories) map[c] ??= o.id;
  writeFileSync(mapFile(project.slug), JSON.stringify({ note: 'Overture category -> trade of project ' + project.name, map }));
  return Object.keys(map).length;
}

// Cities for search: where the project's catalogue has the most businesses, else the market's big cities.
export function topCities(pdb, country, limit) {
  // Catalogue spellings vary (WIEN / Wien): count case-insensitively, show capitalised names.
  const rows = pdb.prepare(`select min(trim(city)) city, count(*) n from places where country=? and trim(coalesce(city,''))<>''
    group by lower(trim(city)) order by n desc limit ?`).all(country, limit);
  const tidy = c => c === c.toUpperCase() ? c.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : c;
  return rows.length ? rows.map(r => tidy(r.city)) : markets[country]?.[2] || [];
}
// One search profile per city, one task per trade term; created once the catalogue knows the cities.
export function ensureSearchProfiles(db, project, pdb) {
  if (!project.search?.on) return 0;
  let created = 0;
  for (const country of project.countries) {
    // Without a Google (Serper) key: Seznam for Czechia, Slovakia and the German-speaking markets (as Zrobee does),
    // Bing Maps elsewhere, where Seznam finds next to nothing.
    const engine = process.env.SERPER_API_KEY ? 'serper' : ['CZ', 'SK', 'AT', 'DE'].includes(country) ? 'seznam' : 'bingmaps';
    const exists = db.prepare(`select 1 from scraper_profiles where json_extract(config,'$.project')=? and json_extract(config,'$.country')=?`).get(project.slug, country);
    if (exists) continue;
    const loaded = pdb.prepare('select 1 from loads where country=?').get(country);
    if (!loaded && !project.obory.every(o => !o.categories.length)) continue;
    db.exec('begin');
    try {
      const upsert = db.prepare('insert into scraper_profiles(name,config,enabled,next_at) values(?,?,1,0) on conflict(config) do update set enabled=1,message=null');
      const add = db.prepare('insert or ignore into scraper_tasks(profile,service,term) values(?,?,?)');
      for (const city of topCities(pdb, country, project.search.cities)) {
        const config = JSON.stringify({ project: project.slug, country, city, engine });
        upsert.run(project.name + ' · ' + city, config);
        const { id } = db.prepare('select id from scraper_profiles where config=?').get(config);
        for (const o of project.obory) for (const term of o.terms) add.run(id, o.id, term);
        created++;
      }
      db.exec('commit');
    } catch (error) { db.exec('rollback'); throw error; }
  }
  return created;
}

export function searchCounts(db, slug, country) {
  return new Map(db.prepare(`select r.service, count(*) n, sum(r.email is not null) emails from ${qualifiedSearch} r join scraper_profiles p on p.id=r.profile
    where json_extract(p.config,'$.project')=? and json_extract(p.config,'$.country')=? group by r.service`).all(slug, country).map(r => [r.service, r]));
}

// Per trade: catalogue businesses, website checks, e-mails, how many went to the admin, search finds.
export function projectCoverage(db, pdb, project, country) {
  const rows = new Map(pdb.prepare(`select service, count(*) places, sum(coalesce(email, web_email) is not null) emails,
      sum(website is not null) websites, sum(website is not null and web_status is not null and web_status<>'running') checked,
      sum(admin_lead is not null) inAdmin from places where country=? group by service`).all(country).map(r => [r.service, r]));
  const search = searchCounts(db, project.slug, country);
  const obory = project.obory.map(o => {
    const r = rows.get(o.id) || {}, s = search.get(o.id) || {};
    return { id: o.id, name: o.name, places: r.places || 0, emails: r.emails || 0, websites: r.websites || 0, checked: r.checked || 0,
      inAdmin: r.inAdmin || 0, search: s.n || 0, searchEmails: s.emails || 0 };
  });
  const sum = k => obory.reduce((n, o) => n + o[k], 0);
  const load = pdb.prepare('select release, rows, loaded_at from loads where country=?').get(country) || null;
  return { obory, totals: { places: sum('places'), emails: sum('emails'), websites: sum('websites'), checked: sum('checked'),
    inAdmin: sum('inAdmin'), search: sum('search'), searchEmails: sum('searchEmails') }, load };
}

export function* projectCsv(db, pdb, project, country) {
  const names = new Map(project.obory.map(o => [o.id, o.name]));
  yield '﻿' + ['Obor', 'Firma', 'E-mail', 'Telefon', 'Web', 'Město', 'PSČ', 'Adresa', 'Země', 'Zdroj', 'Zdroj e-mailu', 'V adminu']
    .map(csvCell).join(';') + '\r\n';
  let buffer = '';
  for (const r of pdb.prepare(`select * from places where country=? and (coalesce(email, web_email) is not null or phone is not null or web_phone is not null)
      order by service, name`).iterate(country)) {
    buffer += [names.get(r.service), r.name, r.email || r.web_email, r.phone || r.web_phone, r.website, r.city, r.postcode, r.street, r.country,
      'Overture Places', r.email ? 'katalog' : r.web_source, r.admin_lead ? 'ano' : ''].map(csvCell).join(';') + '\r\n';
    if (buffer.length > 65536) { yield buffer; buffer = ''; }
  }
  for (const r of db.prepare(`select r.* from ${qualifiedSearch} r join scraper_profiles p on p.id=r.profile
      where json_extract(p.config,'$.project')=? and json_extract(p.config,'$.country')=? order by r.service, r.company`).iterate(project.slug, country)) {
    buffer += [names.get(r.service), r.company, r.email, r.phone, r.website, r.city, '', '', country, 'Vyhledávání', r.evidence, '']
      .map(csvCell).join(';') + '\r\n';
    if (buffer.length > 65536) { yield buffer; buffer = ''; }
  }
  if (buffer) yield buffer;
}

// ---------- the project's own admin (Supabase) ----------
const keyPath = slug => process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Atmosferi', 'projects', slug + '.xml') : null;
const validKey = key => /^(eyJ[\w-]+\.[\w-]+\.[\w-]+|sb_secret_[\w-]{20,})$/.test(key || '');

// Tables and columns the key can see, from the PostgREST OpenAPI description.
export async function adminSchema(url, key, fetcher = fetch) {
  url = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) fail('Adresa adminu musí být https://<projekt>.supabase.co.');
  if (!validKey(key)) fail('Vlož secret (sb_secret_…) nebo service_role klíč projektu.');
  const response = await fetcher(url + '/rest/v1/', { headers: { ...authHeaders(key), Accept: 'application/openapi+json' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (response.status === 401 || response.status === 403) fail('Admin klíč nepřijal. Zkontroluj, že je to secret / service_role klíč.');
  if (!response.ok) fail('Admin neodpověděl (HTTP ' + response.status + ').');
  const spec = await response.json();
  return Object.entries(spec.definitions || {}).map(([name, def]) => ({ name,
    columns: Object.entries(def.properties || {}).map(([column, p]) => ({ name: column, type: p.format || p.type, required: (def.required || []).includes(column) })) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
// Column guesses for the mapping step.
const guesses = { company: /^(company(_name)?|firma|nazev(_firmy)?|name|business_name|organization)$/, email: /^(e_?mail|email_address)$/,
  phone: /^(phone|telefon|tel|phone_number|mobile)$/, website: /^(website|web|url|homepage|site)$/, city: /^(city|mesto|town|locality)$/,
  country: /^(country|zeme|country_code)$/, category: /^(category|obor|kategorie|industry|segment|subcategory)$/, source: /^(source|zdroj|lead_source)$/ };
export function guessColumns(columns) {
  const names = columns.map(c => c.name), out = {};
  for (const [field, pattern] of Object.entries(guesses)) out[field] = names.find(n => pattern.test(n.toLowerCase())) || '';
  return out;
}

async function checkAdmin(destination, key, fetcher = fetch) {
  const tables = await adminSchema(destination.url, key, fetcher);
  const table = tables.find(t => t.name === destination.table);
  if (!table) fail('Tabulka ' + destination.table + ' v adminu není.');
  for (const column of Object.values(destination.columns)) if (!table.columns.some(c => c.name === column)) fail('Sloupec ' + column + ' v tabulce není.');
}

export async function storeProjectKey(slug, key) {
  const file = keyPath(slug);
  if (!file) fail('Klíč jde uložit jen ve Windows.');
  const child = execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; $k=[Console]::In.ReadLine(); New-Item -ItemType Directory -Force -Path (Split-Path $env:PROJECT_KEY_FILE) | Out-Null; ConvertTo-SecureString $k -AsPlainText -Force | Export-Clixml -LiteralPath $env:PROJECT_KEY_FILE"],
    { windowsHide: true, timeout: 15000, env: { ...process.env, PROJECT_KEY_FILE: file } });
  const done = new Promise((resolve, reject) => child.on('exit', code => code === 0 ? resolve() : reject(new Error('Klíč se nepodařilo uložit.'))).on('error', reject));
  child.stdin.end(key + '\n');
  await done;
}
const keys = new Map();
export async function projectKey(slug) {
  const cached = keys.get(slug);
  if (cached && cached.until > Date.now()) return cached.key;
  const file = keyPath(slug);
  if (!file || !existsSync(file)) return null;
  const { stdout } = await exec('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; [Net.NetworkCredential]::new('',(Import-Clixml -LiteralPath $env:PROJECT_KEY_FILE)).Password"],
    { windowsHide: true, timeout: 15000, env: { ...process.env, PROJECT_KEY_FILE: file } });
  const key = stdout.trim();
  if (!validKey(key)) return null;
  keys.set(slug, { key, until: Date.now() + 15 * 60000 });
  return key;
}

// Nightly import: businesses with an e-mail not sent yet; e-mails the table already has are skipped.
export async function runProjectImport(pdb, project, key, { trigger = 'night', fetcher = fetch, now = () => Date.now() } = {}) {
  const d = project.destination, cap = importSettings(pdb).cap;
  const names = new Map(project.obory.map(o => [o.id, o.name]));
  const run = Number(pdb.prepare('insert into import_runs(country,started,trigger) values(?,?,?)').run(project.countries.join(','), now(), trigger).lastInsertRowid);
  const totals = { sent: 0, inserted: 0, merged: 0, skipped: 0, failed: 0 }, reasons = {};
  let error = null;
  const base = d.url + '/rest/v1/' + d.table;
  const headers = { ...authHeaders(key), 'Content-Type': 'application/json' };
  const record = pdb.prepare(`insert into imports(place_id,country,at,status,lead_id,email,detail) values(?,?,?,?,?,?,?)
    on conflict(place_id) do update set at=excluded.at,status=excluded.status,lead_id=excluded.lead_id,email=excluded.email,detail=excluded.detail`);
  const pick = pdb.prepare(`select p.* from places p left join imports i on i.place_id=p.place_id
    where p.country in (select value from json_each(?)) and coalesce(p.email,p.web_email) is not null and p.admin_lead is null
      and (i.place_id is null or (i.status='failed' and i.at<?)) order by p.email is null, p.confidence desc, p.place_id limit ?`);
  try {
    while (totals.sent < cap) {
      const places = pick.all(JSON.stringify(project.countries), now() - 20 * 3600000, Math.min(25, cap - totals.sent));
      if (!places.length) break;
      const emails = [...new Set(places.map(p => (p.email || p.web_email).toLowerCase()))];
      const q = new URLSearchParams({ select: d.columns.email, [d.columns.email]: 'in.(' + emails.map(e => '"' + e.replace(/"/g, '') + '"').join(',') + ')' });
      const existing = await fetcher(base + '?' + q, { headers, redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!existing.ok) throw new Error('Admin HTTP ' + existing.status + ' při kontrole duplicit.');
      const known = new Set((await existing.json()).map(r => String(r[d.columns.email] || '').toLowerCase()));
      const fresh = [], seen = new Set();
      for (const p of places) {
        const email = (p.email || p.web_email).toLowerCase();
        if (known.has(email) || seen.has(email)) { totals.skipped++; reasons['Už v adminu'] = (reasons['Už v adminu'] || 0) + 1; record.run(p.place_id, p.country, now(), 'skipped', null, email, 'Už v adminu'); continue; }
        seen.add(email); fresh.push([p, email]);
      }
      if (fresh.length) {
        const rows = fresh.map(([p, email]) => {
          const row = {};
          const set = (field, value) => { if (d.columns[field] && value != null && value !== '') row[d.columns[field]] = value; };
          set('company', p.name); set('email', email); set('phone', p.phone || p.web_phone); set('website', p.website);
          set('city', p.city); set('country', p.country); set('category', names.get(p.service)); set('source', d.sourceValue);
          return row;
        });
        const response = await fetcher(base, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(rows), redirect: 'error', signal: AbortSignal.timeout(60000) });
        if (!response.ok) {
          const body = await response.text().catch(() => '');
          let message = 'HTTP ' + response.status;
          try { message = JSON.parse(body).message || message; } catch { /* plain */ }
          for (const [p, email] of fresh) { totals.failed++; record.run(p.place_id, p.country, now(), 'failed', null, email, message.slice(0, 200)); }
          reasons[message.slice(0, 80)] = (reasons[message.slice(0, 80)] || 0) + fresh.length;
          if (response.status >= 500 || response.status === 401 || response.status === 403) throw new Error('Import do adminu: ' + message);
        } else {
          for (const [p, email] of fresh) {
            totals.inserted++; record.run(p.place_id, p.country, now(), 'inserted', null, email, null);
            pdb.prepare('update places set admin_lead=? where place_id=?').run('import:' + d.table, p.place_id);
          }
        }
      }
      totals.sent += places.length;
    }
  } catch (e) { error = e.message; }
  pdb.prepare(`update import_runs set finished=?,sent=?,inserted=?,merged=?,skipped=?,failed=?,error=?,reasons=? where id=?`)
    .run(now(), totals.sent, totals.inserted, totals.merged, totals.skipped, totals.failed, error, JSON.stringify(reasons), run);
  return { ...totals, error, reasons };
}

export function projectImportState(pdb, project, connected) {
  if (project.destination?.kind !== 'admin') return null;
  const settings = importSettings(pdb);
  const last = pdb.prepare('select * from import_runs order by id desc limit 1').get() || null;
  const pending = pdb.prepare(`select count(*) n from places p left join imports i on i.place_id=p.place_id
    where p.country in (select value from json_each(?)) and coalesce(p.email,p.web_email) is not null and p.admin_lead is null
      and (i.place_id is null or i.status='failed')`).get(JSON.stringify(project.countries)).n;
  const inserted = pdb.prepare(`select count(*) n from imports where status='inserted'`).get().n;
  let reasons = {};
  try { reasons = JSON.parse(last?.reasons || '{}'); } catch { /* none */ }
  return { settings, connected, pending, inserted, merged: 0, table: project.destination.table, last: last && { ...last, reasons } };
}
export const projectKeyStored = slug => { const f = keyPath(slug); return Boolean(f && existsSync(f)); };
