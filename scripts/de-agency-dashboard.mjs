import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { collectorStatus, history, openPlan, scopeConfig, snapshot, states, updateControl, updateMunicipality, updateScope, workDir } from './lib/de-agency-plan.mjs';
import { zrobeeCatalog, initLibrary, saveProfile, changeProfile, libraryState, profileCsv, runLibraryPage } from './lib/zrobee-scrapers.mjs';
import {scraperAnalytics} from './lib/scraper-analytics.mjs';

const port = 4317;
const host = `127.0.0.1:${port}`;
const adminOrigin = 'https://www.atmosferi.com';
const runTask = promisify(execFile);
async function openDashboard() {
  for(let attempt=0;;attempt++) {
    let connection;
    try { connection=openPlan();initLibrary(connection);return connection; }
    catch(error) {
      connection?.close();
      if(![5,6].includes(error.errcode) || attempt>=12) throw error;
      await delay(1500);
    }
  }
}
const db = await openDashboard();
const analyticsCache=new Map();
let catalog, nextPageBusy=false;
function loadLibrary() {
  if(!catalog) {
    try { catalog=zrobeeCatalog(); }
    catch { throw Object.assign(new Error('Katalog Zrobee nelze načíst. Zkontroluj sousední složku zrobee nebo nastavení ZROBEE_REPO.'),{status:503}); }
  }
  return catalog;
}
async function libraryTick() {
  if(nextPageBusy || !db.prepare('select 1 from scraper_profiles where enabled=1 and next_at<=? limit 1').get(Date.now())) return;
  nextPageBusy=true;
  try { await runLibraryPage(db,loadLibrary()); }
  catch(error){ console.error('Sběr Zrobee:',error.message); }
  finally {nextPageBusy=false;}
}
const csvName = /^leads-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-\d+\.csv$/;
const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/dashboard.css': ['dashboard.css', 'text/css; charset=utf-8'],
  '/overview.js': ['overview.js', 'text/javascript; charset=utf-8'],
  '/dashboard.js': ['dashboard.js', 'text/javascript; charset=utf-8'],
  '/zrobee': ['zrobee.html', 'text/html; charset=utf-8'],
  '/zrobee.js': ['zrobee.js', 'text/javascript; charset=utf-8'],
  '/outcomes.js': ['outcomes.js', 'text/javascript; charset=utf-8'],
};

async function list(folder, pattern) {
  try { return (await readdir(folder)).filter((file) => pattern.test(file)).sort().reverse(); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

async function importActivity(page) {
  const pattern = /^batch-\d{13}-\d+-\d{2}\.json$/;
  const folders = Object.fromEntries(['pending', 'imported'].map((name) => [name, join(workDir, name)]));
  const [pending, imported] = await Promise.all(Object.values(folders).map((folder) => list(folder, pattern)));
  const pairs = [...pending.map((name) => [name, 'pending']), ...imported.map((name) => [name, 'imported'])];
  pairs.sort(([a], [b]) => b.localeCompare(a));
  const recent = await Promise.all(pairs.slice(page * 12, (page + 1) * 12).map(async ([name, status]) => {
    try {
      const rows = JSON.parse(await readFile(join(folders[status], name), 'utf8'));
      return { name, status, at: Number(name.split('-')[1]), count: rows.length,
        companies: rows.map(({ company_name, city, website, notes }) => ({ company: company_name, city, website,
          category: notes?.match(/^Obor: ([^\r\n]+)/m)?.[1], specialty: notes?.match(/^Specializace: ([^\r\n]+)/m)?.[1] })) };
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }));
  return { pending: pending.length, imported: imported.length, recent: recent.filter(Boolean) };
}

async function input(req) {
  if (req.headers.origin !== `http://${host}` || !/^application\/json(?:;|$)/.test(req.headers['content-type'] ?? '')) {
    throw Object.assign(new Error('Požadavek musí přijít z místního panelu.'), { status: 403 });
  }
  req.setEncoding('utf8');
  let text = '';
  for await (const chunk of req) {
    text += chunk.toString('utf8');
    if (text.length > 262144) throw Object.assign(new Error('Požadavek je příliš velký.'), { status: 413 });
  }
  try {
    const target = JSON.parse(text);
    if (!target || typeof target !== 'object' || Array.isArray(target)) throw new Error();
    return target;
  } catch { throw Object.assign(new Error('Neplatná změna plánu.'), { status: 400 }); }
}

const server = createServer(async (req, res) => {
  const json = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  if (req.headers.host !== host) return json({ error: 'Panel je dostupný jen na tomto PC.' }, 403);
  const url = new URL(req.url, `http://${host}`);
  try {
    if (req.method === 'GET') {
      const chart=url.pathname.match(/^\/api\/analytics\/(atmosferi|zrobee)$/);
      if(chart) {
        const project=chart[1], cached=analyticsCache.get(project);
        if(cached && cached.until>Date.now()) return json(cached.data);
        const data=scraperAnalytics(db,project,project==='zrobee'?loadLibrary():null);
        analyticsCache.set(project,{data,until:Date.now()+60000});
        return json(data);
      }
      if(url.pathname==='/fonts/norms.woff2') {
        const font=await readFile(new URL('../admin/public/fonts/TTNormsProVariable.woff2',import.meta.url));
        return res.writeHead(200,{'Content-Type':'font/woff2','Cache-Control':'private, max-age=86400'}).end(font);
      }
      if (url.pathname === '/api/library') {
        const {categories,native,countries,envReady,denoReady}=loadLibrary();
        return json({categories:categories.map(({id,name,category})=>({id,name,category})),native,countries,envReady,denoReady});
      }
      if (url.pathname === '/api/profiles') return json(libraryState(db));
      if (url.pathname === '/api/collector') return json(collectorStatus(db));
      if (url.pathname === '/api/daily-checks') {
        const project=url.searchParams.get('project'),day=url.searchParams.get('day');
        if (!['atmosferi','zrobee'].includes(project) || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return json({error:'Neplatný výběr.'},400);
        const start=new Date(day+'T00:00:00'),end=new Date(start);
        end.setDate(end.getDate()+1);
        if (!Number.isFinite(+start)) return json({error:'Neplatné datum.'},400);
        return json(db.prepare('select host,city,term,outcome,email_found from web_checks where project=? and at>=? and at<? order by at desc,rowid desc limit 100').all(project,+start,+end));
      }
      const csv=url.pathname.match(/^\/profiles\/(\d+)\.csv$/);
      if(csv) return res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="zrobee-'+csv[1]+'.csv"'}).end(profileCsv(db,Number(csv[1]),loadLibrary()));
      if (url.pathname === '/api/summary') {
        if (req.headers.origin && ![adminOrigin, `http://${host}`].includes(req.headers.origin)) {
          return json({ error: 'Tento web nemá přístup ke stavu sběru.' }, 403);
        }
        res.setHeader('Vary', 'Origin');
        if (req.headers.origin === adminOrigin) res.setHeader('Access-Control-Allow-Origin', adminOrigin);
        const { paused, current, counts, activity } = snapshot(db, {}, { includeRows: false });
        const batches = await list(join(workDir, 'pending'), /^batch-\d{13}-\d+-\d{2}\.json$/);
        const last = activity.find((job) => !current || job.ags === current.ags);
        return json({ paused, current, counts, pending: batches.length, last: last ? {
          name: last.name, term: last.term, pages: last.pages, status: last.status, at: last.finished ?? last.started,
        } : null });
      }
      if (Object.hasOwn(assets, url.pathname)) {
        const [file, contentType] = assets[url.pathname];
        const content = await readFile(new URL(`./local-agency-dashboard/${file}`, import.meta.url));
        return res.writeHead(200, { 'Content-Type': contentType }).end(content);
      }
      if (url.pathname === '/api/plan') return json({ ...snapshot(db, Object.fromEntries(url.searchParams)), states });
      if (url.pathname === '/api/imports') return json(await importActivity(Math.max(0, parseInt(url.searchParams.get('page'), 10) || 0)));
      if (url.pathname === '/api/scope') return json(scopeConfig(db));
      if (url.pathname === '/api/history') return json(history(db, url.searchParams.get('before')));
      if (url.pathname === '/api/exports') return json((await list(join(workDir, '..'), csvName)).slice(0, 12));
      const name = url.pathname.slice('/download/'.length);
      if (url.pathname.startsWith('/download/') && csvName.test(name)) {
        const content = await readFile(join(workDir, '..', name));
        return res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` }).end(content);
      }
    }
    if(req.method==='PATCH' && url.pathname==='/api/profiles') {
      const body=await input(req);
      if(body.action==='save') return json({id:saveProfile(db,body,loadLibrary())});
      if(nextPageBusy && body.action==='repeat') return json({error:'Počkej na dokončení právě zpracovávané stránky.'},409);
      changeProfile(db,Number(body.id),body.action,loadLibrary());
      if(body.action==='start' || body.action==='repeat') void libraryTick();
      return json({ok:true});
    }
    if (req.method === 'PATCH' && url.pathname === '/api/control') {
      const inputData = await input(req);
      const state = updateControl(db, inputData);
      if (inputData.paused === false) {
        try {
          await runTask('schtasks.exe', ['/Run', '/TN', 'Atmosferi - DE Marketing Agencies'], {windowsHide:true, timeout:10000});
        } catch {
          return json({error:'Sběr je povolený, ale okamžité spuštění úlohy Windows selhalo. Zkontroluj Plánovač úloh.'}, 503);
        }
      }
      return json(state);
    }
    if (req.method === 'PATCH' && url.pathname === '/api/scope') return json(updateScope(db, await input(req)));
    const municipality = url.pathname.match(/^\/api\/municipalities\/(\d{8}|[A-Z]{2}-[0-9a-f]{24})$/);
    if (req.method === 'PATCH' && municipality) {
      const updated = updateMunicipality(db, municipality[1], await input(req));
      return json(updated ? { updated } : { error: 'Obec nebyla nalezena.' }, updated ? 200 : 404);
    }
    return json({ error: 'Stránka nebyla nalezena.' }, 404);
  } catch (error) {
    const status = error.status || (error.code === 'ENOENT' ? 404 : 500);
    if (status === 500) console.error(error);
    return json({ error: status === 500 ? 'Místní panel nemůže načíst data.' : error.message }, status);
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Atmosferi · sběr kontaktů http://${host}/`));

let refreshWorker;
function checkCatalogs() {
  if (refreshWorker) return;
  refreshWorker = spawn(process.execPath,[fileURLToPath(new URL('./refresh-lead-catalogs.mjs',import.meta.url))],
    {windowsHide:true,stdio:['ignore','inherit','inherit']});
  refreshWorker.on('error', error => console.error('Obnova katalogu:',error.message));
  refreshWorker.on('close', () => { refreshWorker = null; });
}
server.once('listening',checkCatalogs);
setInterval(()=>void libraryTick(),30000).unref();
setInterval(checkCatalogs,5*60000).unref();
