import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createWriteStream } from 'node:fs';
import { collectorStatus, history, openPlan, scopeConfig, setActiveCountries, snapshot, states, updateControl, updateMunicipality, updateScope, workDir, writeProjectSetting } from './lib/de-agency-plan.mjs';
import { zrobeeCatalog, initLibrary, saveProfile, changeProfile, libraryState, profileCsv, runLibraryPage } from './lib/zrobee-scrapers.mjs';
import {scraperAnalytics} from './lib/scraper-analytics.mjs';
import {platformState,projectSettings,zrobeeFallbackCountries,zrobeeLeads} from './lib/scraper-platform.mjs';
import {initLeadIndex,refreshLeadIndex,leadList} from './lib/lead-index.mjs';
import {atmosferiCountryCsv,zrobeeSearchCsvRows} from './lib/country-export.mjs';
import {openZrobeeCatalog,enrichCatalogBatch,catalogCoverage,catalogPlaces,catalogCsv,gapServices,catalogCountries} from './lib/zrobee-catalog.mjs';
import {createGapProfiles,zrobeeRepo} from './lib/zrobee-scrapers.mjs';
import {adminConfigured,resolveAdminConnection,keyFromCli,storeAdminKey,syncAdmin,markPlacesInAdmin,adminCoverage} from './lib/zrobee-admin.mjs';
import {importCountries,importDue,runImport,importState,setImportSettings} from './lib/zrobee-import.mjs';
import {readProjectSetting} from './lib/de-agency-plan.mjs';
import {feedBingMaps} from './lib/catalog-sources.mjs';
import {initMaps,collectMapPage} from './bing-map-collector.mjs';
import {repeatCheck} from './lib/scraper-checks.mjs';
import {adminRow} from './find-business-leads.mjs';
import {queueBackgroundRows} from './lib/de-agency-background.mjs';
import {markets} from './lib/business-lead-markets.mjs';
import {saveProfileLead} from './lib/zrobee-scrapers.mjs';
import {initRecheck,enqueueMisses,recheckBatch} from './lib/web-recheck.mjs';
import {initProjects,listProjects,getProject,createProject,updateProject,deleteProject,searchCategories,adminSchema,guessColumns,openProjectDb,
  projectCategories,projectCoverage,projectCsv,projectImportState,projectKey,projectKeyStored,runProjectImport,ensureSearchProfiles,projectCountries} from './lib/custom-projects.mjs';
const repeating=new Set();

const port = 4317;
const host = `127.0.0.1:${port}`;
const adminOrigin = 'https://www.atmosferi.com';
const runTask = promisify(execFile);
const collectorTask = 'Atmosferi - DE Marketing Agencies';
let lastCollectorStart = 0;
async function startCollector() {
  lastCollectorStart = Date.now();
  try {
    await runTask('schtasks.exe', ['/Run', '/TN', collectorTask], {windowsHide:true, timeout:10000});
    return true;
  } catch (error) {
    console.error('Spuštění sběrače:', error.message.split('\n')[0]);
    return false;
  }
}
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
// The panel writes its own log. On Windows a console pipe is synchronous: if the task's log redirect stalls,
// every console.log would freeze the panel. Child processes (catalogue loads) log into the same file.
const logStream=createWriteStream(join(workDir,'dashboard-node.log'),{flags:'a'});
logStream.on('error',()=>{/* a log that cannot be written must not stop the panel */});
const stamp=()=>new Date().toLocaleString('sv').replace(' ','T');
for(const level of ['log','info','warn','error']){
  console[level]=(...args)=>logStream.write(stamp()+' '+args.map(a=>typeof a==='string'?a:a instanceof Error?(a.stack||a.message):JSON.stringify(a)).join(' ')+'\n');
}
const childLog=child=>{for(const stream of [child.stdout,child.stderr])stream?.on('data',chunk=>logStream.write(chunk));};
process.on('uncaughtException',error=>{logStream.write(stamp()+' Pád panelu: '+(error.stack||error.message)+'\n');logStream.end(()=>process.exit(1));setTimeout(()=>process.exit(1),2000).unref();});
// A blocked event loop shows up here instead of as a silently hanging page.
let lastBeat=Date.now();
setInterval(()=>{const lag=Date.now()-lastBeat-5000;if(lag>8000)console.warn('Panel byl '+Math.round(lag/1000)+' s zablokovaný.');lastBeat=Date.now();},5000).unref();
const db = await openDashboard();
initMaps(db);
initRecheck(db);
initLeadIndex(db);
const zrobeeDb = openZrobeeCatalog();
// Zrobee for German-speaking markets: Austria and Germany are switched on once; the user can change it later.
if(!readProjectSetting(db,'zrobee_dach_setup')){
  const current=projectSettings(db,zrobeeFallbackCountries).zrobee.countries;
  writeProjectSetting(db,'zrobee_countries',[...new Set([...current,'AT','DE'])]);
  writeProjectSetting(db,'zrobee_dach_setup',true);
}
// Zrobee abroad, first test markets: Serbia, Sweden and Norway (catalogue + websites; switch off in the country dialog).
if(!readProjectSetting(db,'zrobee_nordic_balkan_setup')){
  const stored=readProjectSetting(db,'zrobee_countries');
  writeProjectSetting(db,'zrobee_countries',[...new Set([...(Array.isArray(stored)?stored:['AT','DE']),'RS','SE','NO'])]);
  writeProjectSetting(db,'zrobee_nordic_balkan_setup',true);
}
const coverageCache=new Map();
function zrobeeSearchCounts(country){
  return new Map(db.prepare(`select r.service,count(*) n from scraper_results r join scraper_profiles p on p.id=r.profile
    where json_extract(p.config,'$.country')=? and json_extract(p.config,'$.project') is null group by r.service`).all(country).map(r=>[r.service,r.n]));
}
function zrobeeCoverage(country,catalog){
  const cached=coverageCache.get(country);
  if(cached && cached.until>Date.now()) return cached.data;
  const data=catalogCoverage(zrobeeDb,country,catalog.categories,zrobeeSearchCounts(country),adminCoverage(zrobeeDb,country,catalog.categories));
  data.admin.connected=adminConfigured(zrobeeRepo);
  if(importCountries.includes(country)){data.import=importState(zrobeeDb,country,data.admin.connected);data.import.busy=importBusy===country;}
  coverageCache.set(country,{data,until:Date.now()+60000});
  return data;
}
const indexLeads=(options)=>refreshLeadIndex(db,workDir,options).catch(error=>console.error('Index kontaktů:',error.message));

// ---------- projects from the wizard ----------
initProjects(db);
const projectDbs=new Map();
function projectDb(p){if(!projectDbs.has(p.slug))projectDbs.set(p.slug,openProjectDb(p));return projectDbs.get(p.slug);}
const projectOption=code=>({code,name:markets[code]?.[1]||code});
function projectPhase(p){
  if(!p.on)return 'paused';
  const loading=Object.values(readProjectSetting(db,'project_catalog_'+p.slug)||{}).some(v=>v?.status==='loading');
  const searching=db.prepare(`select 1 from scraper_profiles s join scraper_tasks t on t.profile=s.id where s.enabled=1 and t.done=0 and json_extract(s.config,'$.project')=? limit 1`).get(p.slug);
  return loading||searching||projectWebBusy===p.slug?'working':'idle';
}
function addProjectTabs(state){
  for(const p of listProjects(db))state.projects[p.slug]={name:p.name,custom:true,on:p.on,countries:p.countries,phase:projectPhase(p),available:projectCountries.map(projectOption)};
  return state;
}
function projectProfiles(slug,country,p){
  const names=new Map(p.obory.map(o=>[o.id,o.name]));
  const rows=db.prepare(`select s.id,s.name,s.config,s.enabled,s.message,t.service,t.term,t.pages,t.done,
      (select count(*) from scraper_results r where r.profile=s.id and r.service=t.service) leads
    from scraper_profiles s left join scraper_tasks t on t.profile=s.id where json_extract(s.config,'$.project')=? and json_extract(s.config,'$.country')=? order by s.id`).all(slug,country);
  const out=new Map();
  for(const r of rows){
    if(!out.has(r.id)){const cfg=JSON.parse(r.config);out.set(r.id,{id:r.id,name:r.name,country,city:cfg.city||'',enabled:Boolean(r.enabled),message:r.message,terms:[]});}
    if(r.service)out.get(r.id).terms.push({service:r.service,term:r.term,category:names.get(r.service)||r.term,group:'',pages:r.pages,done:Boolean(r.done),leads:r.leads});
  }
  return [...out.values()].map(x=>({...x,state:x.message?'warn':!x.enabled?(x.terms.every(t=>t.done)?'done':'off'):!p.on||!p.countries.includes(country)?'off':'run'}));
}
function projectView(p){
  const pdb=projectDb(p),status=readProjectSetting(db,'project_catalog_'+p.slug)||{};
  const countries=p.countries.map(code=>{
    const coverage=projectCoverage(db,pdb,p,code),profiles=projectProfiles(p.slug,code,p),catalogStatus=status[code]||null;
    const busy=catalogStatus?.status==='loading'||profiles.some(x=>x.state==='run')||(coverage.totals.websites>coverage.totals.checked);
    return {code,name:projectOption(code).name,coverage,profiles,catalogStatus,
      state:!p.on?'off':busy?'run':coverage.totals.places||profiles.length?'done':'queue',
      leads:coverage.totals.emails+coverage.totals.searchEmails};
  });
  const sum=k=>countries.reduce((n,c)=>n+c.coverage.totals[k],0);
  const connected=p.destination?.kind==='admin'?projectKeyStored(p.slug):false;
  const importState=projectImportState(pdb,p,connected);
  if(importState)importState.busy=projectImportBusy===p.slug;
  return {custom:true,slug:p.slug,name:p.name,obory:p.obory,search:p.search,destination:p.destination,import:importState,
    phase:projectPhase(p),active:countries.reduce((n,c)=>n+c.profiles.filter(x=>x.state==='run').length,0),countries,kpiNote:'celkem',
    kpis:[['Firem v katalogu',sum('places')],['S e-mailem',sum('emails')+sum('searchEmails')],['Prověřené weby',sum('checked')],
      ...(p.destination?.kind==='admin'?[['V adminu',sum('inAdmin')]]:[])]};
}
// Catalogue loads run in their own worker, so a new project starts within minutes.
let projectWorker;
function checkProjectCatalogs(){
  if(projectWorker||!listProjects(db).some(p=>p.on))return;
  projectWorker=spawn(process.execPath,[fileURLToPath(new URL('./refresh-lead-catalogs.mjs',import.meta.url)),'--projects'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  childLog(projectWorker);
  projectWorker.on('error',error=>console.error('Katalog projektů:',error.message));
  projectWorker.on('close',()=>{projectWorker=null;});
}
// Websites (e-mails), search pages and the nightly admin import of every switched-on project.
let projectWebBusy=null,projectSearchBusy=false,projectImportBusy=null;
async function projectWebTick(){
  if(projectWebBusy)return;
  try{
    for(;;){
      let worked=0;
      for(const p of listProjects(db).filter(x=>x.on)){
        projectWebBusy=p.slug;
        worked+=await enrichCatalogBatch(projectDb(p),{countries:p.countries,categories:projectCategories(p),limit:4});
      }
      if(!worked)break;
    }
  }catch(error){console.error('Projekty · weby:',error.message);}
  finally{projectWebBusy=null;}
}
async function projectSearchTick(){
  if(projectSearchBusy)return;
  projectSearchBusy=true;
  try{
    for(const p of listProjects(db).filter(x=>x.on&&x.search?.on)){
      ensureSearchProfiles(db,p,projectDb(p));
      const catalog={categories:p.obory.map(o=>({id:o.id,name:o.name,labels:{},phrases:o.words,terms:o.terms}))};
      await runLibraryPage(db,catalog,{countries:p.countries,project:p.slug});
    }
  }catch(error){console.error('Projekty · hledání:',error.message);}
  finally{projectSearchBusy=false;}
}
async function projectImportRun(p,trigger='night'){
  if(projectImportBusy)return {error:'Import právě běží.'};
  const key=await projectKey(p.slug).catch(()=>null);
  if(!key)return {error:'Chybí uložený klíč adminu projektu.'};
  projectImportBusy=p.slug;
  try{
    const result=await runProjectImport(projectDb(p),p,key,{trigger});
    console.log(JSON.stringify({source:'Import projektu '+p.name,trigger,...result}));
    return result;
  }finally{projectImportBusy=null;}
}
setInterval(()=>{
  for(const p of listProjects(db).filter(x=>x.on&&x.destination?.kind==='admin'))
    if(importDue(projectDb(p),p.countries.join(','))){void projectImportRun(p);break;}
},5*60000).unref();
setInterval(()=>void projectWebTick(),60000).unref();
setInterval(()=>void projectSearchTick(),30000).unref();
setInterval(checkProjectCatalogs,5*60000).unref();
const analyticsCache=new Map();
let catalog, nextPageBusy=false;
function loadLibrary() {
  if(!catalog) {
    try { catalog=zrobeeCatalog(); }
    catch { throw Object.assign(new Error('Katalog Zrobee nelze načíst. Zkontroluj sousední složku zrobee nebo nastavení ZROBEE_REPO.'),{status:503}); }
  }
  return catalog;
}
function zrobeeCountries() {
  try { return loadLibrary().countries; } catch { return zrobeeFallbackCountries; }
}
async function libraryTick() {
  if(nextPageBusy || !db.prepare('select 1 from scraper_profiles where enabled=1 and next_at<=? limit 1').get(Date.now())) return;
  const {zrobee}=projectSettings(db,zrobeeCountries());
  if(!zrobee.on || !zrobee.countries.length) return;
  nextPageBusy=true;
  try { await runLibraryPage(db,loadLibrary(),{countries:zrobee.countries}); }
  catch(error){ console.error('Sběr Zrobee:',error.message); }
  finally {nextPageBusy=false;}
}
const csvName = /^leads-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-\d+\.csv$/;
const assets = {
  '/': ['platform.html', 'text/html; charset=utf-8'],
  '/platform.js': ['platform.js', 'text/javascript; charset=utf-8'],
  '/platform.css': ['platform.css', 'text/css; charset=utf-8'],
  '/atmosferi': ['index.html', 'text/html; charset=utf-8'],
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
      const receipt=db.prepare('select inserted,confirmed from import_receipts where batch=?').get(name);
      const result=receipt?.inserted===rows.length?'Přidáno do adminu':receipt?.inserted===0?'Bez nového záznamu':receipt?'Potvrzeno pouze za dávku':null;
      return { name, status, receipt, at: Number(name.split('-')[1]), count: rows.length,
        companies: rows.map(({ company_name, city, website, notes }) => ({ company: company_name, city, website,
          result,category: notes?.match(/^Obor: ([^\r\n]+)/m)?.[1], specialty: notes?.match(/^Specializace: ([^\r\n]+)/m)?.[1] })) };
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
      if(url.pathname==='/api/platform'){
        const custom=getProject(db,url.searchParams.get('project')||'');
        if(custom){
          const state=addProjectTabs(platformState(db,zrobeeCountries(),{project:custom.slug}));
          state.view=projectView(custom);
          return json(state);
        }
        const project=url.searchParams.get('project')==='Zrobee'?'Zrobee':'Atmosferi';
        let catalog=null;
        if(project==='Zrobee'){try{catalog=loadLibrary();}catch{/* names fall back to stored terms */}}
        void indexLeads();
        const state=platformState(db,zrobeeCountries(),{project,catalog});
        if(project==='Zrobee' && catalog){
          const status=readProjectSetting(db,'zrobee_overture_status');
          for(const c of state.view.countries) if(catalogCountries.includes(c.code)) {
            c.coverage=zrobeeCoverage(c.code,catalog);
            c.catalogStatus=status?.countries?.includes(c.code)?status:null;
            // A country whose catalogue is loading or loaded is being worked on, not "without a plan".
            if(c.state==='empty'&&(c.catalogStatus?.status==='loading'||c.coverage.totals.places||c.coverage.admin.firms))c.state=c.catalogStatus?.status==='loading'?'run':'queue';
          }
        }
        return json(addProjectTabs(state));
      }
      if(url.pathname==='/api/project-categories')return json(searchCategories(url.searchParams.get('q')||''));
      const placesOf=url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/places$/);
      if(placesOf){
        const p=getProject(db,placesOf[1]);if(!p)return json({error:'Projekt neexistuje.'},404);
        const country=url.searchParams.get('country')||'';if(!p.countries.includes(country))return json({error:'Neplatná země.'},400);
        const names=new Map(p.obory.map(o=>[o.id,o.name])),service=url.searchParams.get('service')||'';
        const rows=catalogPlaces(projectDb(p),{country,service,query:(url.searchParams.get('q')||'').trim().slice(0,80)}).map(r=>({company:r.name,email:r.email||r.web_email,
          phone:r.phone||r.web_phone,website:r.website,city:r.city,specialty:names.get(r.service),kindName:p.name,extra:[],
          status:r.admin_lead?'inAdmin':r.web_status==null||r.web_status==='running'?(r.website?'queued':'catalog'):'checked',source:'Overture Places',emailSource:r.email?'katalog':r.web_source}));
        return json(rows);
      }
      if(url.pathname==='/api/zrobee/places'){
        const country=url.searchParams.get('country')||'';
        if(!catalogCountries.includes(country))return json({error:'Neplatná země.'},400);
        const catalog=loadLibrary(),byId=new Map(catalog.categories.map(c=>[c.id,c]));
        const service=url.searchParams.get('service')||'',query=(url.searchParams.get('q')||'').trim().slice(0,80),group=url.searchParams.get('group')||'';
        const services=group?catalog.categories.filter(c=>c.category===group).map(c=>c.id):null;
        const rows=catalogPlaces(zrobeeDb,{country,service,services,query}).map(r=>({company:r.name,email:r.email||r.web_email,phone:r.phone||r.web_phone,
          website:r.website,city:r.city,specialty:byId.get(r.service)?.name,kindName:byId.get(r.service)?.category,
          extra:r.web_services?JSON.parse(r.web_services).map(id=>byId.get(id)?.name).filter(Boolean):[],
          status:r.admin_lead?'inAdmin':r.web_status==null||r.web_status==='running'?(r.website?'queued':'catalog'):'checked',source:'Overture Places',emailSource:r.email?'katalog':r.web_source}));
        return json(rows);
      }
      if(url.pathname==='/api/leads'){
        const query=(url.searchParams.get('q')||'').trim().slice(0,80);
        if(url.searchParams.get('project')==='zrobee'){
          const profile=Number(url.searchParams.get('profile'));
          if(!Number.isSafeInteger(profile))return json({error:'Neplatný profil.'},400);
          let catalog=null;
          const owner=db.prepare("select json_extract(config,'$.project') slug from scraper_profiles where id=?").get(profile)?.slug;
          const p=owner?getProject(db,owner):null;
          if(p)catalog={categories:p.obory.map(o=>({id:o.id,name:o.name,category:p.name}))};
          else{try{catalog=loadLibrary();}catch{/* optional */}}
          return json(zrobeeLeads(db,{profile,service:url.searchParams.get('service')||'',query},catalog));
        }
        const country=url.searchParams.get('country')||'';
        if(!/^[A-Z]{2}$/.test(country))return json({error:'Neplatná země.'},400);
        await indexLeads({force:true});
        return json(leadList(db,{country,term:url.searchParams.get('term')||'',source:url.searchParams.get('source')||'',query}));
      }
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
      if (url.pathname === '/api/collector') {
        const maps=db.prepare('select count(*) queries,sum(found>0) successful,sum(error is not null) errors from bing_map_queries').get();
        maps.places=db.prepare('select count(*) n from bing_map_places').get().n;
        return json({...collectorStatus(db),maps});
      }
      if (url.pathname === '/api/daily-checks') {
        const project=url.searchParams.get('project'),day=url.searchParams.get('day');
        if (!['atmosferi','zrobee'].includes(project) || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return json({error:'Neplatný výběr.'},400);
        const start=new Date(day+'T00:00:00'),end=new Date(start);
        end.setDate(end.getDate()+1);
        if (!Number.isFinite(+start)) return json({error:'Neplatné datum.'},400);
        const params=[project,+start,+end], filters=['project=?','at>=?','at<?'];
        for(const column of ['city','outcome']){
          const value=url.searchParams.get(column);
          if(value){filters.push(column+'=?');params.push(value);}
        }
        const cursor=url.searchParams.get('before');
        if(cursor){
          if(!/^\d{1,15}:\d{1,15}$/.test(cursor)) return json({error:'Neplatná pozice.'},400);
          filters.push('(at,rowid)<(?,?)');
          params.push(...cursor.split(':').map(Number));
        }
        const page='select host,city,term,outcome,email_found,at,rowid as id from web_checks where '+filters.join(' and ')+' order by at desc,rowid desc limit 100';
        return json(db.prepare("select p.*,s.url,s.evidence_url,r.check_id as repeatable,r.result,i.inserted from ("+page+") p left join web_check_sources s on s.check_id=p.id left join web_check_replays r on r.check_id=p.id left join import_receipts i on i.batch=json_extract(r.result,'$.batch') order by p.at desc,p.id desc").all(...params));
      }
      const projectCsvPath=url.pathname.match(/^\/export\/([a-z0-9-]+)\/([A-Z]{2})\.csv$/);
      const csvProject=projectCsvPath&&!['atmosferi','zrobee'].includes(projectCsvPath[1])?getProject(db,projectCsvPath[1]):null;
      if(csvProject){
        const country=projectCsvPath[2];if(!csvProject.countries.includes(country))return json({error:'Neplatná země.'},400);
        res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+csvProject.slug+'-'+country.toLowerCase()+'-'+new Date().toISOString().slice(0,10)+'.csv"'});
        for(const chunk of projectCsv(db,projectDb(csvProject),csvProject,country)) if(!res.write(chunk)) await new Promise(r=>res.once('drain',r));
        res.end();return;
      }
      const countryCsv=url.pathname.match(/^\/export\/(atmosferi|zrobee)\/([A-Z]{2})\.csv$/);
      if(countryCsv){
        const [,project,country]=countryCsv;
        let body;
        if(project==='atmosferi'){await indexLeads({force:true});body=atmosferiCountryCsv(db,country);}
        const name=project+'-'+country.toLowerCase()+'-'+new Date().toISOString().slice(0,10)+'.csv';
        if(project==='zrobee'){
          // Catalogue businesses plus search results, streamed: a whole country can be hundreds of thousands of rows.
          let catalog={categories:[]};try{catalog=loadLibrary();}catch{/* names stay empty */}
          const group=url.searchParams.get('group')||undefined;
          res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+name+'"'});
          for(const chunk of catalogCsv(zrobeeDb,country,catalog.categories,{group})) if(!res.write(chunk)) await new Promise(r=>res.once('drain',r));
          res.end(zrobeeSearchCsvRows(db,country,catalog,{group}));
          return;
        }
        return res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+name+'"'}).end(body);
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
    if(req.method==='POST' && url.pathname==='/api/recheck') {
      const {project,id,at}=await input(req);
      if(!['atmosferi','zrobee'].includes(project)||!Number.isSafeInteger(id)||!Number.isSafeInteger(at))return json({error:'Neplatná kontrola.'},400);
      if(repeating.has(id)||repeating.size>=4)return json({error:'Kontrola právě probíhá nebo jsou obsazena všechna místa. Zkus to později.'},409);
      repeating.add(id);
      try{
        const result=await repeatCheck(db,{project,id,at},undefined,async(project,lead,site)=>{
          if(project==='atmosferi'){
            lead.countryName ??= markets[lead.country]?.[1] || lead.country;
            const [batch]=await queueBackgroundRows([adminRow(lead,'recheck')]);
            return {batch};
          }
          if(!site.profile || !db.prepare('select 1 from scraper_tasks where profile=? and service=? limit 1').get(site.profile,site.service))return {destination:'missingProfile'};
          saveProfileLead(db,site.profile,site.service,lead);
          return {destination:'profile'};
        });
        return json(result);
      }finally{repeating.delete(id);}
    }
    if(req.method==='POST' && url.pathname==='/api/zrobee/gaps') {
      const {country}=await input(req);
      if(!catalogCountries.includes(country))return json({error:'Neplatná země.'},400);
      const catalog=loadLibrary();
      coverageCache.delete(country);
      const services=gapServices(zrobeeCoverage(country,catalog));
      const result=createGapProfiles(db,catalog,{country,services});
      void libraryTick();
      return json({...result,services:services.length});
    }
    if(req.method==='POST' && url.pathname==='/api/zrobee/admin-connect') {
      // Connect the Zrobee admin once: the key the Supabase CLI already has, or one pasted here.
      const body=await input(req);
      const key=body.key?String(body.key):await keyFromCli();
      if(!key)return json({error:'Klíč se nepodařilo získat automaticky. Vlož service_role (secret) klíč ze Supabase.',needKey:true},409);
      try{await storeAdminKey(key);}catch(error){return json({error:error.message,needKey:true},400);}
      coverageCache.clear();setTimeout(()=>void adminTick(),500);
      return json({ok:true});
    }
    if(req.method==='POST' && url.pathname==='/api/zrobee/import') {
      const {country,action}=await input(req);
      if(!importCountries.includes(country))return json({error:'Import do adminu je zatím jen pro Rakousko.'},400);
      coverageCache.delete(country);
      if(action==='on'||action==='off')return json(setImportSettings(zrobeeDb,{on:action==='on'}));
      if(action!=='run')return json({error:'Neznámá akce.'},400);
      const blocked=importBlocked(country);
      if(blocked)return json({error:blocked},409);
      void importTick(country,'manual');
      return json({started:true});
    }
    if(req.method==='PATCH' && url.pathname==='/api/profiles') {
      const body=await input(req);
      if(body.action==='save') return json({id:saveProfile(db,body,loadLibrary())});
      if(nextPageBusy && body.action==='repeat') return json({error:'Počkej na dokončení právě zpracovávané stránky.'},409);
      changeProfile(db,Number(body.id),body.action,loadLibrary());
      if(body.action==='start' || body.action==='repeat') void libraryTick();
      return json({ok:true});
    }
    if(req.method==='POST'&&url.pathname==='/api/custom-projects/schema'){
      const body=await input(req);
      const tables=await adminSchema(body.url,String(body.key||'').trim());
      return json(tables.map(t=>({...t,guess:guessColumns(t.columns)})));
    }
    if(req.method==='POST'&&url.pathname==='/api/custom-projects'){
      const created=await createProject(db,await input(req));
      checkProjectCatalogs();setTimeout(()=>void projectWebTick(),5000);
      return json({slug:created.slug,name:created.name});
    }
    const customPath=url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)(\/import)?$/);
    const customProject=customPath&&!['atmosferi','zrobee'].includes(customPath[1])?getProject(db,customPath[1]):null;
    if(customPath&&!['atmosferi','zrobee'].includes(customPath[1])&&!customProject)return json({error:'Projekt neexistuje.'},404);
    if(customProject&&customPath[2]&&req.method==='POST'){
      const {action}=await input(req),pdb=projectDb(customProject);
      if(action==='on'||action==='off')return json(setImportSettings(pdb,{on:action==='on'}));
      if(action!=='run')return json({error:'Neznámá akce.'},400);
      if(projectImportBusy)return json({error:'Import právě běží.'},409);
      void projectImportRun(customProject,'manual');
      return json({started:true});
    }
    if(customProject&&!customPath[2]&&req.method==='PATCH'){
      const p=updateProject(db,customProject.slug,await input(req));
      if(p.on){checkProjectCatalogs();void projectWebTick();}
      return json({ok:true});
    }
    if(customProject&&!customPath[2]&&req.method==='DELETE'){
      await input(req);deleteProject(db,customProject.slug);projectDbs.get(customProject.slug)?.close();projectDbs.delete(customProject.slug);
      return json({ok:true});
    }
    const project=url.pathname.match(/^\/api\/projects\/(atmosferi|zrobee)$/);
    if (req.method === 'PATCH' && project) {
      const body=await input(req);
      if (body.on!==undefined && typeof body.on!=='boolean') return json({error:'Neplatný stav projektu.'},400);
      if (project[1]==='atmosferi') {
        if (body.countries!==undefined) setActiveCountries(db, body.countries);
        if (typeof body.on==='boolean') updateControl(db,{paused:!body.on});
        if (body.on===true && !(await startCollector())) {
          return json({error:'Sběr je zapnutý, ale úlohu Windows se nepodařilo spustit. Zkontroluj Plánovač úloh (Atmosferi - DE Marketing Agencies).'},503);
        }
      } else {
        if (body.countries!==undefined) {
          const available=zrobeeCountries();
          if (!Array.isArray(body.countries) || !body.countries.every(code=>available.includes(code))) return json({error:'Neplatný výběr zemí.'},400);
          writeProjectSetting(db,'zrobee_countries',[...new Set(body.countries)]);
        }
        if (typeof body.on==='boolean') writeProjectSetting(db,'zrobee_paused',!body.on);
        if (body.on===true) void libraryTick();
      }
      return json(platformState(db,zrobeeCountries()));
    }
    if (req.method === 'PATCH' && url.pathname === '/api/control') {
      const inputData = await input(req);
      const state = updateControl(db, inputData);
      if (inputData.paused === false) {
        if (!(await startCollector())) {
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
    {windowsHide:true,stdio:['ignore','pipe','pipe']});
  childLog(refreshWorker);
  refreshWorker.on('error', error => console.error('Obnova katalogu:',error.message));
  refreshWorker.on('close', () => { refreshWorker = null; });
}
server.once('listening',checkCatalogs);
server.once('listening',()=>setTimeout(checkProjectCatalogs,15000));
let mapBusy=false;
async function mapTick(){
  if(mapBusy)return;
  mapBusy=true;
  try{const scan=await collectMapPage(db);if(scan?.count)feedBingMaps(db);}catch(e){console.error('Bing Maps:',e.message);}finally{mapBusy=false;}
}
server.once('listening',mapTick);
setInterval(mapTick,30000).unref();
// Watchdog: while Atmosferi is switched on, a collector without a heartbeat is restarted (at most every 3 minutes).
async function collectorWatchdog(){
  const {paused,phase}=collectorStatus(db);
  if(paused || !['offline','error'].includes(phase) || Date.now()-lastCollectorStart<180000) return;
  console.log('Sběrač Atmosferi nehlásí stav ('+phase+'), spouštím úlohu znovu.');
  await startCollector();
}
server.once('listening',()=>setTimeout(()=>void collectorWatchdog(),20000));

// Re-check every website where an earlier version of the contact logic found nothing.
let recheckBusy=false;
async function recheckTick(){
  if(recheckBusy)return;
  recheckBusy=true;
  try{
    const queued=enqueueMisses(db);
    if(queued)console.log('Nové prověření webů bez kontaktu: ve frontě '+queued+' webů.');
    // Re-read the project switches before every batch so turning a project off stops it within one batch.
    const allowedNow=()=>{
      const settings=projectSettings(db,zrobeeCountries());
      return (project,input)=>project==='atmosferi'?settings.atmosferi.on && settings.atmosferi.countries.includes(input.country):
        settings.zrobee.on && (!input.country || settings.zrobee.countries.includes(input.country));
    };
    const deliver=async(project,found)=>{
      if(project==='atmosferi'){
        const rows=found.map(({lead})=>{lead.countryName ??= markets[lead.country]?.[1] || lead.country;return adminRow(lead,'recheck');});
        await queueBackgroundRows(rows);
        console.log('Nové prověření: '+rows.length+' nových e-mailů do importu adminu.');
        return;
      }
      for(const {lead,site} of found){
        if(site.profile && db.prepare('select 1 from scraper_tasks where profile=? and service=? limit 1').get(site.profile,site.service))
          saveProfileLead(db,site.profile,site.service,lead);
      }
    };
    while(await recheckBatch(db,{allowed:allowedNow(),deliver,limit:6})){ /* keep draining while there is work */ }
  }catch(error){console.error('Nové prověření webů:',error.message);setTimeout(()=>void recheckTick(),30000).unref();}
  finally{recheckBusy=false;}
}
server.once('listening',()=>setTimeout(()=>void recheckTick(),30000));
server.once('listening',()=>void indexLeads({force:true}));

// Zrobee catalogue: visit business websites for e-mails and the services they list, while Zrobee is on.
let catalogBusy=false;
async function catalogTick(){
  if(catalogBusy)return;
  catalogBusy=true;
  try{
    let catalog;try{catalog=loadLibrary();}catch{return;}
    for(;;){
      const {zrobee}=projectSettings(db,zrobeeCountries());
      const countries=zrobee.on?zrobee.countries.filter(c=>catalogCountries.includes(c)):[];
      if(!await enrichCatalogBatch(zrobeeDb,{countries,categories:catalog.categories,limit:6}))break;
    }
  }catch(error){console.error('Zrobee katalog · weby:',error.message);}
  finally{catalogBusy=false;}
}
server.once('listening',()=>setTimeout(()=>void catalogTick(),45000));

// Zrobee admin mirror: which businesses the admin already has, per switched-on catalogue country (read-only).
let adminBusy=false,lastPlaceRows=new Map();
async function adminTick(){
  if(adminBusy)return;
  adminBusy=true;
  try{
    const connection=await resolveAdminConnection(zrobeeRepo);
    if(!connection)return;
    const {zrobee}=projectSettings(db,zrobeeCountries());
    for(const country of zrobee.countries.filter(c=>catalogCountries.includes(c))){
      let result;
      try{result=await syncAdmin(zrobeeDb,country,connection);}
      catch(error){console.error('Admin Zrobee ('+country+'):',error.message);continue;}
      const rows=zrobeeDb.prepare('select count(*) n, sum(web_email is not null) w from places where country=?').get(country);
      const key=rows.n+':'+rows.w;
      if(result.changed||lastPlaceRows.get(country)!==key){
        const linked=await markPlacesInAdmin(zrobeeDb,country);
        lastPlaceRows.set(country,key);
        coverageCache.delete(country);
        if(result.changed||linked)console.log(JSON.stringify({source:'Admin Zrobee',country,changed:result.changed,linked}));
      }
    }
  }catch(error){console.error('Admin Zrobee:',error.message);}
  finally{adminBusy=false;}
}
server.once('listening',()=>setTimeout(()=>void adminTick(),20000));

// Nightly import into the Zrobee admin: only after the admin mirror is current, so nothing it has is sent again.
let importBusy=null;
function importBlocked(country){
  if(importBusy||adminBusy)return 'Import nebo synchronizace s adminem právě běží, zkus to za chvíli.';
  if(!adminConfigured(zrobeeRepo))return 'Chybí připojení k adminu Zrobee.';
  const sync=zrobeeDb.prepare('select status from admin_sync where country=?').get(country);
  if(sync?.status!=='ready')return 'Čeká se, až panel načte, co admin už má.';
  return null;
}
async function importTick(country,trigger='night'){
  const blocked=importBlocked(country);
  if(blocked)return {error:blocked};
  importBusy=country;
  try{
    const connection=await resolveAdminConnection(zrobeeRepo);
    const result=await runImport(zrobeeDb,country,connection,{trigger});
    console.log(JSON.stringify({source:'Import do adminu Zrobee',country,trigger,...result}));
    return result;
  }finally{importBusy=null;coverageCache.delete(country);setTimeout(()=>void adminTick(),5000);}
}
setInterval(()=>{
  const {zrobee}=projectSettings(db,zrobeeCountries());
  if(!zrobee.on)return;
  for(const country of importCountries)if(zrobee.countries.includes(country)&&importDue(zrobeeDb,country)){void importTick(country);break;}
},5*60000).unref();
setInterval(()=>void adminTick(),10*60000).unref();
setInterval(()=>void catalogTick(),3*60000).unref();
setInterval(()=>void recheckTick(),5*60000).unref();
setInterval(()=>void collectorWatchdog(),60000).unref();
setInterval(()=>void libraryTick(),30000).unref();
setInterval(checkCatalogs,5*60000).unref();
