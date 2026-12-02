import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { control, openPlan, scopeConfig, workDir } from './lib/de-agency-plan.mjs';
import { germanBoundaries } from './lib/business-lead-boundaries.mjs';
import { loadOverture } from './lib/overture-agencies.mjs';
import { feedBingMaps, refreshOsm } from './lib/catalog-sources.mjs';
import { openZrobeeCatalog, catalogFile, catalogCountries } from './lib/zrobee-catalog.mjs';
import { initProjects, listProjects, mapFile, projectFile, writeMap } from './lib/custom-projects.mjs';

const run = promisify(execFile);
const day = 86400000;
const root = resolve(workDir,'..');
const exporter = fileURLToPath(new URL('./export-overture-agencies.py',import.meta.url));
// Bump when matching or index metadata changes, even within a Places release.
const matcherVersion = 2;
function read(db,key) {
  const value = db.prepare('select value from settings where key=?').get(key);
  return value ? JSON.parse(value.value) : null;
}
function save(db,key,value) {
  db.prepare('insert or replace into settings values (?,?)').run(key,JSON.stringify(value));
}
function enabled(db) {
  const scope = scopeConfig(db);
  const state = control(db);
  if (state.paused || !state.kinds.includes('marketing')) return [];
  return scope.active.filter(country => scope.markets[country].overture).map(country => {
    const areas = country === 'DE' ? state.registry : scope.markets[country].cities;
    const inputs = [matcherVersion,areas,country === 'DE' ? new Date().getUTCFullYear() : null];
    return {country, fingerprint:createHash('sha256').update(JSON.stringify(inputs)).digest('hex')};
  });
}
async function latestRelease(db) {
  const previous = read(db,'overture_latest');
  if (previous?.checked > Date.now()-day) return previous.release;
  const response = await fetch('https://stac.overturemaps.org/catalog.json',{signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw new Error('Overture STAC HTTP '+response.status);
  const {links} = await response.json();
  const releases = links.filter(link => link.rel==='child').map(link =>
    /^https:\/\/stac\.overturemaps\.org\/(\d{4}-\d{2}-\d{2}\.\d+)\/catalog\.json$/.exec(new URL(link.href,response.url).href)?.[1]
  ).filter(Boolean).sort((a,b) => a.localeCompare(b,'en',{numeric:true}));
  const release = releases.at(-1);
  if (!release) throw new Error('STAC neobsahuje žádné rozpoznané vydání.');
  save(db,'overture_latest',{release,checked:Date.now()});
  return release;
}

function pythonCommand() {
  const bundled = join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe');
  return process.env.LEAD_FINDER_PYTHON || (existsSync(bundled) ? bundled : 'python');
}
const pythonEnv = () => ({...process.env,PYTHONPATH:[join(root,'python-packages'),process.env.PYTHONPATH].filter(Boolean).join(delimiter)});

// Zrobee: Overture Places businesses of the switched-on countries, into zrobee-catalog.sqlite.
const zrobeeExporter = fileURLToPath(new URL('./export-zrobee-overture.py',import.meta.url));
export async function refreshZrobeeCatalog(db) {
  if (read(db,'zrobee_paused')) return;
  const stored = read(db,'zrobee_countries');
  const countries = (Array.isArray(stored) ? stored : []).filter(c => catalogCountries.includes(c));
  if (!countries.length) return;
  const status = read(db,'zrobee_overture_status');
  const lease = read(db,'zrobee_overture_lease');
  // A lease only holds while the worker that took it is alive (a dashboard restart kills it mid-load).
  if (lease?.until > Date.now() && alive(lease.pid)) return;
  const retries=read(db,'zrobee_overture_retries')||{};
  if(status?.retryAt>Date.now())for(const c of status.countries||[])retries[c]??=status.retryAt;
  const release = await latestRelease(db);
  const catalog = openZrobeeCatalog(undefined,{reader:true,busy:2000});
  let due;
  try {
    const loaded = new Map((catalog.prepare("select 1 from sqlite_master where type='table' and name='loads'").get()?catalog.prepare('select country,release from loads').all():[]).map(r => [r.country,r.release]));
    due = countries.filter(c => loaded.get(c) !== release && !(retries[c]>Date.now()));
  } finally { catalog.close(); }
  if (!due.length) return;
  // One country at a time, Austria first: a small market is usable within minutes, not after Germany.
  due.sort((a, b) => (a === 'AT' ? -1 : b === 'AT' ? 1 : 0));
  try {
    for (const country of due) {
      save(db,'zrobee_overture_lease',{until:Date.now()+8*3600000,countries:[country],pid:process.pid});
      save(db,'zrobee_overture_status',{status:'loading',countries:[country],release,at:Date.now()});
      try {
        const {stdout} = await run(pythonCommand(),[zrobeeExporter,release,catalogFile,'--countries',country],{windowsHide:true,timeout:8*3600000,env:pythonEnv(),maxBuffer:1<<20});
        save(db,'zrobee_overture_status',{status:'ready',countries:[country],release,at:Date.now(),result:stdout.trim().split('\n').at(-1)});
        console.log('Zrobee katalog:',stdout.trim());
      } catch (error) {
        retries[country]=Date.now()+30*60000;
        save(db,'zrobee_overture_retries',retries);
        save(db,'zrobee_overture_status',{status:'error',countries:[country],release,at:Date.now(),retryAt:retries[country],
          detail:String(error.stderr || error.message).trim().split('\n').at(-1).slice(0,240)});
        console.warn('Katalog '+country+': '+String(error.stderr||error.message).trim().split('\n').at(-1).slice(0,240));
      }
    }
  } finally { db.prepare('delete from settings where key=?').run('zrobee_overture_lease'); }
}

function alive(pid) {
  if (!Number.isInteger(pid)) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

async function cachedSnapshot(country,release) {
  const path = join(root,'overture-'+country.toLowerCase()+'-addresses.json');
  let file;
  try {
    file = await open(path,'r');
    const {buffer,bytesRead} = await file.read(Buffer.alloc(150),0,150,0);
    const header = buffer.toString('utf8',0,bytesRead);
    if (header.includes('"release": "'+release+'"') && header.includes('"country": "'+country+'"')) return path;
  } catch (error) { if (error.code!=='ENOENT') throw error; }
  finally { await file?.close(); }
  await run(pythonCommand(),[exporter,release,path,'--country',country],{windowsHide:true, timeout:90*60000, env:pythonEnv()});
  return path;
}

export async function refreshCatalogs(db) {
  const targets = enabled(db);
  if (!targets.length) return;
  const token = randomUUID();
  const leaseKey = 'overture_refresh_lease';
  db.exec('BEGIN IMMEDIATE');
  try {
    if (read(db,leaseKey)?.until > Date.now()) { db.exec('COMMIT'); return; }
    save(db,leaseKey,{token,until:Date.now()+2*3600000});
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  try {
    const release = await latestRelease(db);
    for (const {country,fingerprint} of targets) {
      const key = 'overture_refresh_'+country;
      const previous = read(db,key);
      if (previous?.release === release && previous.fingerprint === fingerprint &&
          (previous.status === 'ready' || previous.retryAt > Date.now())) continue;
      if (!enabled(db).some(item => item.country===country && item.fingerprint===fingerprint)) continue;
      save(db,leaseKey,{token,until:Date.now()+2*3600000});
      save(db,key,{release,fingerprint,status:'loading',at:Date.now()});
      try {
        const path = await cachedSnapshot(country,release);
        const boundaries = country==='DE' ? await germanBoundaries() : null;
        const snapshot = JSON.parse(await readFile(path,'utf8'));
        if (snapshot.country!==country || snapshot.release!==release) throw new Error('Nesouhlasí země nebo vydání souboru.');
        if (!enabled(db).some(item => item.country===country && item.fingerprint===fingerprint)) continue;
        const result = loadOverture(db,snapshot,boundaries);
        save(db,key,{release,fingerprint,status:'ready',at:Date.now()});
        console.log(JSON.stringify(result));
      } catch (error) {
        const busy = error.message.includes('právě běží');
        const detail = busy ? 'Čeká na dokončení dávky.' : (error.stderr || error.message).trim().split('\n').at(-1).slice(0,240);
        save(db,key,{release,fingerprint,status:busy?'waiting':'error',detail,at:Date.now(),retryAt:Date.now()+(busy?3:30)*60000});
      }
    }
  } catch (error) {
    for (const {country} of targets) save(db,'overture_refresh_'+country,{status:'error',detail:error.message.slice(0,240),at:Date.now()});
    throw error;
  } finally {
    db.prepare("delete from settings where key=? and json_extract(value,'$.token')=?").run(leaseKey,token);
  }
}

// OpenStreetMap and Bing Maps run for the same countries as Overture (the catalogue job).
export async function refreshOtherCatalogs(db) {
  const countries = enabled(db).map(target => target.country);
  if (!countries.length) return;
  try {
    const bing = feedBingMaps(db);
    if (bing.added) console.log(JSON.stringify({source:'Bing Maps',...bing}));
  } catch (error) { console.warn('Bing Maps katalog:', error.message); }
  const osm = await refreshOsm(db,{countries,boundariesFor:country => country==='DE' ? germanBoundaries() : null});
  for (const result of osm) console.log(JSON.stringify({source:'OpenStreetMap',...result}));
}

// Projects from the dashboard wizard: their trades' Overture categories, country by country.
export async function refreshProjectCatalogs(db) {
  initProjects(db);
  for (const project of listProjects(db).filter(p => p.on)) {
    const key = 'project_catalog_'+project.slug;
    const state = read(db,key) || {};
    if (state.lease?.until > Date.now() && alive(state.lease.pid)) continue;
    if (!writeMap(project)) continue;
    const release = await latestRelease(db);
    const catalog = openZrobeeCatalog(projectFile(project.slug));
    let due;
    try {
      const loaded = new Map(catalog.prepare('select country,release from loads').all().map(r => [r.country,r.release]));
      due = project.countries.filter(c => loaded.get(c) !== release && !(state[c]?.retryAt > Date.now()));
    } finally { catalog.close(); }
    for (const country of due) {
      const mark = value => { const next = read(db,key) || {}; next[country] = value; save(db,key,next); };
      save(db,key,{...(read(db,key) || {}),lease:{until:Date.now()+2*3600000,pid:process.pid}});
      mark({status:'loading',release,at:Date.now()});
      try {
        const {stdout} = await run(pythonCommand(),[zrobeeExporter,release,projectFile(project.slug),'--countries',country,'--map',mapFile(project.slug)],
          {windowsHide:true,timeout:2*3600000,env:pythonEnv(),maxBuffer:1<<20});
        mark({status:'ready',release,at:Date.now()});
        console.log('Projekt '+project.name+' · katalog:',stdout.trim());
      } catch (error) {
        mark({status:'error',release,at:Date.now(),retryAt:Date.now()+2*3600000,detail:String(error.stderr || error.message).trim().split('\n').at(-1).slice(0,240)});
        console.warn('Projekt '+project.name+' · katalog:', error.message);
      }
    }
    const next = read(db,key) || {}; delete next.lease; save(db,key,next);
  }
}

if (import.meta.main && process.argv.includes('--projects')) {
  const db = openPlan();
  try { await refreshProjectCatalogs(db); } finally { db.close(); }
} else if (import.meta.main) {
  const db = openPlan();
  try {
    try { await refreshCatalogs(db); } catch (error) { console.warn('Overture:', error.message); }
    await refreshOtherCatalogs(db);
    try { await refreshZrobeeCatalog(db); } catch (error) { console.warn('Zrobee katalog:', error.message); }
  } finally { db.close(); }
}
