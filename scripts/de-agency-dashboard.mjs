import {qualifiedSearch} from './lib/lead-quality.mjs';
import {projectOption,projectPhase,addProjectTabs} from './lib/dashboard-project-tabs.mjs';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile, readdir, writeFile, rename } from 'node:fs/promises';
import { readFileSync, statSync, renameSync } from 'node:fs';
import { unlink, stat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createWriteStream } from 'node:fs';
import { collectorStatus, history, openPlan, scopeConfig, setActiveCountries, snapshot, states, updateControl, updateMunicipality, updateScope, workDir, writeProjectSetting } from './lib/de-agency-plan.mjs';
import { zrobeeCatalog, initLibrary, saveProfile, changeProfile, libraryState, profileCsv, runLibraryPage } from './lib/zrobee-scrapers.mjs';
import {scraperAnalytics} from './lib/scraper-analytics.mjs';
import {platformState,projectSettings,zrobeeFallbackCountries,zrobeeLeads} from './lib/scraper-platform.mjs';
import {initLeadIndex,leadList} from './lib/lead-index.mjs';
import {mapCardsCsv,atmosferiCountryCsv,zrobeeSearchCsvRows} from './lib/country-export.mjs';
import {openZrobeeCatalog,enrichCatalogBatch,catalogCoverage,catalogPlaces,catalogCsv,gapServices,catalogCountries,adminCountries} from './lib/zrobee-catalog.mjs';
import {createGapProfiles,createPlanProfiles,zrobeeRepo,largestCities,runMapPage} from './lib/zrobee-scrapers.mjs';
import {startFreezeWatch} from './lib/freeze-watch.mjs';
import {adminConfigured,resolveAdminConnection,keyFromCli,storeAdminKey,syncAdmin,syncAdminAll,markPlacesInAdmin,adminCoverage} from './lib/zrobee-admin.mjs';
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
  projectCategories,projectCoverage,projectCsv,projectImportState,projectKey,projectKeyStored,runProjectImport,ensureSearchProfiles,projectCountries,topCities} from './lib/custom-projects.mjs';
const repeating=new Set();

// DASHBOARD_PORT: a second instance for the start test; the real panel always runs on 4317.
const port = Number(process.env.DASHBOARD_PORT) || 4317;
const host = `127.0.0.1:${port}`;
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
const gateway=new Worker(new URL('./local-dashboard-http.mjs',import.meta.url),{workerData:{port,assets,workDir}});
await once(gateway,'message');
gateway.on('error',error=>console.error('Obsluha panelu:',error.message));
gateway.on('exit',()=>process.exit(1));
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
function initializeProjectSettings(db){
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
}
async function openDashboard() {
  for(let attempt=0;;attempt++) {
    let connection;
    try {
      connection=openPlan();
      initLibrary(connection);
      initMaps(connection);
      initRecheck(connection);
      initLeadIndex(connection);
      initProjects(connection);
      initializeProjectSettings(connection);
      return connection;
    }
    catch(error) {
      connection?.close();
      if(![5,6].includes(error.errcode & 255))throw error;
      if(attempt%12===0)console.warn('Start sběrače čeká na zápis do místní databáze.');
      await delay(Math.min(5000,1000+attempt*500));
    }
  }
}
// The panel writes its own log. On Windows a console pipe is synchronous: if the task's log redirect stalls,
// every console.log would freeze the panel. Child processes (catalogue loads) log into the same file.
// Housekeeping at start: the panel's own log rolls over at 20 MB (one older copy kept).
try{const own=join(workDir,'dashboard-node.log');if(statSync(own).size>20*1048576)renameSync(own,own+'.1');}catch{/* first start */}
const logStream=createWriteStream(join(workDir,'dashboard-node.log'),{flags:'a'});
logStream.on('error',()=>{/* a log that cannot be written must not stop the panel */});
const stamp=()=>new Date().toLocaleString('sv').replace(' ','T');
// The last warnings and errors and the freezes are kept for the health view (Zdraví panelu).
const recentProblems=[],freezes=[];
let lastWorkBeat=Date.now();
let healthQueues=null;
for(const level of ['log','info','warn','error']){
  console[level]=(...args)=>{
    const text=args.map(a=>typeof a==='string'?a:a instanceof Error?(a.stack||a.message):JSON.stringify(a)).join(' ');
    if(level==='warn'||level==='error'){recentProblems.push({at:Date.now(),text:text.slice(0,300)});if(recentProblems.length>30)recentProblems.shift();}
    logStream.write(stamp()+' '+text+'\n');
  };
}
const childLog=child=>{for(const stream of [child.stdout,child.stderr])stream?.on('data',chunk=>logStream.write(chunk));};
// A forgotten .catch somewhere must not take the whole panel down (a nightly import once did): log it, keep running.
process.on('unhandledRejection',error=>logStream.write(stamp()+' Nezachycená chyba: '+(error?.stack||error)+'\n'));
process.on('uncaughtException',error=>{logStream.write(stamp()+' Pád panelu: '+(error.stack||error.message)+'\n');logStream.end(()=>process.exit(1));setTimeout(()=>process.exit(1),2000).unref();});
// A blocked event loop shows up here instead of as a silently hanging page.
let lastBeat=Date.now();
// What the panel was doing when it froze: the jobs started shortly before or during the block.
const activity=[];
const doing=name=>{activity.push([Date.now(),name]);if(activity.length>40)activity.shift();};
// A gap the clock thread saw too is the computer sleeping, not the panel freezing (lib/freeze-watch.mjs);
// a real freeze also leaves a CPU profile in profiles/ that shows where the panel was stuck.
const freezeWatch=process.env.DASHBOARD_SMOKE?null:startFreezeWatch(workDir,{log:text=>console.log(text)});
setInterval(()=>{const lag=Date.now()-lastBeat-5000,since=lastBeat;
  lastBeat=Date.now();
  if(lag<=2000)return;
  const during=[...new Set(activity.filter(([t])=>t>=since-1000).map(([,n])=>n))];
  void (freezeWatch?freezeWatch.classify(lag):Promise.resolve('freeze')).then(kind=>{
    if(kind==='sleep'){if(lag>60000)console.log('Počítač spal '+Math.round(lag/60000)+' min, panel pokračuje.');return;}
    freezes.push({at:Date.now(),ms:lag});if(freezes.length>200)freezes.shift();
    if(lag>60000)panelAlert('zamrznuti','Panel byl '+Math.round(lag/1000)+' s zablokovaný','Hlavní vlákno panelu neodpovídalo '+Math.round(lag/1000)+' s. Co běželo, je v dashboard-node.log.');
    if(lag>8000)console.warn('Panel byl '+Math.round(lag/1000)+' s zablokovaný'+(during.length?' (běželo: '+during.join(', ')+')':'')+'.');
  });},5000).unref();
const db = await openDashboard();
// The collector writes plan.sqlite all the time: the panel waits at most 1.5 s for it instead of five,
// a skipped write (lead index, history) is simply retried on the next run.
db.exec('pragma busy_timeout=1500');
// Short waits on the panel's own connection: a catalogue load in another process must not freeze it for long.
// Reader only: setting the schema up waits for write locks (the catalogue loader writes whole countries),
// which on this thread froze the panel at every start. The catalogue thread does it right after start.
const zrobeeDb = openZrobeeCatalog(undefined,{busy:1500,autocheckpoint:false,reader:true});
// Long catalogue writes (admin links, log checkpoints) run in their own thread.
let catalogWorker=null,catalogSeq=0;
const catalogCalls=new Map();
function inCatalogWorker(op,args={}){
  if(!catalogWorker){
    catalogWorker=new Worker(new URL('./lib/catalog-worker.mjs',import.meta.url));
    catalogWorker.unref();
    catalogWorker.on('message',({id,result,error})=>{const call=catalogCalls.get(id);if(!call)return;catalogCalls.delete(id);error?call.reject(new Error(error)):call.resolve(result);});
    catalogWorker.on('error',error=>console.error('Katalog (vlákno):',error.message));
    catalogWorker.on('exit',()=>{catalogWorker=null;for(const call of catalogCalls.values())call.reject(new Error('Vlákno katalogu skončilo.'));catalogCalls.clear();});
  }
  return new Promise((resolve,reject)=>{const id=++catalogSeq;catalogCalls.set(id,{resolve,reject});catalogWorker.postMessage({id,op,args});});
}
// The panel's connection never folds the log itself (see openZrobeeCatalog); this thread does, soon after start and every 10 minutes.
let catalogWal=null;
const catalogCheckpoint=()=>void inCatalogWorker('checkpoint').then(r=>{catalogWal=r?.wal??null;if(r?.busy)console.log('Katalog · zkrácení logu počká, někdo právě čte (log '+Math.round((r.wal||0)/1048576)+' MB).');})
  .catch(error=>console.error('Katalog · zkrácení logu:',error.message));
setTimeout(catalogCheckpoint,30000).unref();
if(!process.env.DASHBOARD_SMOKE)void inCatalogWorker('ready').catch(error=>console.error('Katalog (příprava):',error.message));
setInterval(catalogCheckpoint,10*60000).unref();
// Heavy read-only views of plan.sqlite (Atmosferi plan, history, project overview) in their own thread.
// If the thread fails, the same view is computed here as before, so nothing is ever missing.
let readWorker=null,readSeq=0;
const readCalls=new Map(),readShared=new Map();
function inReadWorker(op,args={}){
  if(!readWorker){
    readWorker=new Worker(new URL('./lib/read-worker.mjs',import.meta.url));
    readWorker.unref();
    readWorker.on('message',({id,result,error})=>{const call=readCalls.get(id);if(!call)return;readCalls.delete(id);error?call.reject(new Error(error)):call.resolve(result);});
    readWorker.on('error',error=>console.error('Čtení přehledu (vlákno):',error.message));
    readWorker.on('exit',()=>{readWorker=null;for(const call of readCalls.values())call.reject(new Error('Vlákno přehledu skončilo.'));readCalls.clear();});
  }
  return new Promise((resolve,reject)=>{const id=++readSeq;readCalls.set(id,{resolve,reject});readWorker.postMessage({id,op,args});});
}
// Same question asked several times at once (two tabs, quick refreshes): computed once, answered to all.
function readView(op,args,fallback){
  const key=op+JSON.stringify(args),hit=readShared.get(key);
  if(hit)return hit;
  const job=inReadWorker(op,args).catch(error=>{console.error('Čtení přehledu ('+op+'):',error.message);return fallback();})
    .finally(()=>setTimeout(()=>readShared.delete(key),2000));
  readShared.set(key,job);
  return job;
}
let progressSnapshot=null,progressRead=null,progressAt=0;
function cachedAdminProgress(){
  if(!progressRead && Date.now()-progressAt>10000){
    progressRead=inCatalogWorker('adminProgress').then(value=>{progressSnapshot=value;})
      .catch(error=>console.warn('Průběh synchronizace:',error.message))
      .finally(()=>{progressAt=Date.now();progressRead=null;});
  }
  return progressSnapshot;
}
const coverageCache=new Map();
let coverageWorker,coverageId=0;
function prepareCatalogIndexes() {
  if(process.env.DASHBOARD_SMOKE)return; // start test: no background work
  const worker=new Worker(new URL('./zrobee-coverage-worker.mjs',import.meta.url),{workerData:{indexes:true}});
  worker.on('error',error=>{
    console.error('Indexy pro přehled Zrobee:',error.message);
    if([5,6].includes(error.errcode & 255))setTimeout(prepareCatalogIndexes,60000).unref();
  });
}
function expireCoverage(country) {
  const entries=country?[coverageCache.get(country)]:coverageCache.values();
  for(const entry of entries)if(entry)entry.until=0;
}
const coverageRequests=new Map();
function readCoverage(country) {
  if(!coverageWorker){
    const worker=new Worker(new URL('./zrobee-coverage-worker.mjs',import.meta.url));
    coverageWorker=worker;
    worker.on('message',({id,data,error})=>{
      const request=coverageRequests.get(id);
      if(!request)return;
      coverageRequests.delete(id);
      if(error)request.reject(Error(error));else request.resolve(data);
    });
    worker.on('error',error=>console.error('Statistiky Zrobee:',error.message));
    worker.on('exit',()=>{
      coverageWorker=null;
      for(const request of coverageRequests.values())request.reject(Error('Výpočet statistik se přerušil.'));
      coverageRequests.clear();
    });
  }
  return new Promise((resolve,reject)=>{
    const id=++coverageId;
    coverageRequests.set(id,{resolve,reject});
    coverageWorker.postMessage({id,country});
  });
}
// The last computed coverage of each country is kept on disk: after a restart the panel shows it at once
// (and quietly recomputes) instead of "Počítám pokrytí země…" for every country.
const coverageFile=country=>join(workDir,'coverage-v2-'+country+'.json');
function rememberedCoverage(country){
  try{const saved=JSON.parse(readFileSync(coverageFile(country),'utf8'));return saved?.totals?saved:null;}catch{return null;}
}
async function saveCoverage(country,data){
  const file=coverageFile(country),tmp=file+'.'+process.pid+'.tmp';
  try{await writeFile(tmp,JSON.stringify(data));await rename(tmp,file);}catch{/* memory still has it */}
}
function zrobeeCoverage(country){
  let entry=coverageCache.get(country);
  if(!entry){entry={until:0,data:rememberedCoverage(country)};coverageCache.set(country,entry);}
  if(!entry.pending && Date.now()>=entry.until){
    entry.pending=readCoverage(country).then(data=>{
      entry.data=data;entry.error=null;entry.until=Date.now()+60000;
      void saveCoverage(country,data);
      return data;
    }).catch(error=>{
      entry.error=error.message;entry.until=Date.now()+15000;
      console.error('Pokrytí '+country+':',error.message);
    }).finally(()=>{entry.pending=null;});
  }
  if(entry.data?.import)entry.data.import.busy=importBusy===country;
  return entry;
}
// The contact index is written in the collection thread; before that thread is up, here as before.
const workCalls=new Map();let workSeq=0;
// Before the collection thread is up (the first seconds after a start, or half a minute after it crashed)
// the request waits for it: rebuilding the index here froze the whole panel for over a minute.
let indexWaiting=null;
const indexLeads=(options)=>{
  if(!workWorker){indexWaiting={...indexWaiting,...options,force:Boolean(indexWaiting?.force||options?.force)};return Promise.resolve();}
  return new Promise(resolve=>{const id=++workSeq;workCalls.set(id,resolve);workWorker.postMessage({call:'indexLeads',id,options});})
    .then(r=>{if(r?.error)console.error('Index kontaktů:',r.error);return r?.result;});
};

// ---------- projects from the wizard ----------
const projectDbs=new Map();
function projectDb(p){if(!projectDbs.has(p.slug))projectDbs.set(p.slug,openProjectDb(p));return projectDbs.get(p.slug);}
function projectProfiles(slug,country,p){
  const names=new Map(p.obory.map(o=>[o.id,o.name]));
  const rows=db.prepare(`select s.id,s.name,s.config,s.enabled,s.message,t.service,t.term,t.pages,t.done,
      (select count(*) from ${qualifiedSearch} r where r.profile=s.id and r.service=t.service) leads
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
    phase:projectPhase(db,p,projectWebBusy),active:countries.reduce((n,c)=>n+c.profiles.filter(x=>x.state==='run').length,0),countries,kpiNote:'celkem',
    kpis:[['Firem v katalogu',sum('places')],['S e-mailem',sum('emails')+sum('searchEmails')],['Prověřené weby',sum('checked')],
      ...(p.destination?.kind==='admin'?[['V adminu',sum('inAdmin')]]:[])]};
}
// Catalogue loads run in their own worker, so a new project starts within minutes.
let projectWorker;
function checkProjectCatalogs(){
  if(process.env.DASHBOARD_SMOKE)return; // start test: no background work
  if(projectWorker||!listProjects(db).some(p=>p.on))return;
  projectWorker=spawn(process.execPath,[fileURLToPath(new URL('./refresh-lead-catalogs.mjs',import.meta.url)),'--projects'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  childLog(projectWorker);
  projectWorker.on('error',error=>console.error('Katalog projektů:',error.message));
  projectWorker.on('close',()=>{projectWorker=null;});
}
// Websites (e-mails), search pages and the nightly admin import of every switched-on project.
let projectWebBusy=null,projectImportBusy=null;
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
setInterval(checkProjectCatalogs,5*60000).unref();
const analyticsCache=new Map();
let catalog, nextPageBusy=false;
// Collection work (search pages, projects, Bing Maps, re-checks, catalogue websites) runs in its own thread.
let workWorker=null;
function startWork(){
  workWorker=new Worker(new URL('./lib/work-worker.mjs',import.meta.url));
  workWorker.on('message',m=>{
    if(m.id&&workCalls.has(m.id)){const done=workCalls.get(m.id);workCalls.delete(m.id);done(m);return;}
    if(m.beat){lastWorkBeat=Date.now();return;}
    if(m.log)console.log(m.log);
    if(m.error)console.error(m.error);
    if(m.state){if('nextPageBusy' in m.state)nextPageBusy=m.state.nextPageBusy;if('projectWebBusy' in m.state){projectWebBusy=m.state.projectWebBusy;gateway.postMessage({projectWebBusy});}}
  });
  if(indexWaiting){const options=indexWaiting;indexWaiting=null;void indexLeads(options);}
  workWorker.on('error',error=>console.error('Sběr (vlákno):',error.message));
  // A crashed collection thread comes back in half a minute; the panel itself keeps running.
  workWorker.on('exit',code=>{workWorker=null;for(const done of workCalls.values())done({error:'Vlákno sběru skončilo.'});workCalls.clear();nextPageBusy=false;projectWebBusy=null;console.error('Vlákno sběru skončilo ('+code+'), znovu za 30 s.');setTimeout(startWork,30000).unref();});
}
const kick=(name,after=0)=>workWorker?.postMessage({kick:name,after});
const countryLabelCs=code=>markets[code]?.[1]||code;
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
const csvName = /^leads-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-\d+\.csv$/;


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
  doing(req.method+' '+url.pathname);
  try {
    if (req.method === 'GET') {
      if(url.pathname==='/api/platform'){
        const custom=getProject(db,url.searchParams.get('project')||'');
        if(custom){
          const state=addProjectTabs(db,await readView('platform',{custom:custom.slug},()=>platformState(db,zrobeeCountries(),{project:custom.slug})),projectWebBusy);
          state.view=projectView(custom);
          return json(state);
        }
        const project=url.searchParams.get('project')==='Zrobee'?'Zrobee':'Atmosferi';
        let catalog=null;
        if(project==='Zrobee'){try{catalog=loadLibrary();}catch{/* names fall back to stored terms */}}
        void indexLeads();
        const state=await readView('platform',{project},()=>platformState(db,zrobeeCountries(),{project,catalog}));
        if(project==='Zrobee' && catalog){
          const status=readProjectSetting(db,'zrobee_overture_status');
          for(const c of state.view.countries) if(adminCountries.includes(c.code)) {
            // Home markets (CZ, SK, HU) show the admin layer only: they have no Overture catalogue here.
            c.noCatalog=!catalogCountries.includes(c.code);
            const coverage=zrobeeCoverage(c.code);
            c.coverage=coverage.data;
            c.coverageStatus=coverage.error?'error':coverage.pending?'loading':'ready';
            c.catalogStatus=status?.countries?.includes(c.code)?status:null;
            // A country whose catalogue is loading or loaded is being worked on, not "without a plan".
            if(c.state==='empty'&&(c.catalogStatus?.status==='loading'||c.coverage?.totals.places||c.coverage?.admin.firms))c.state=c.catalogStatus?.status==='loading'?'run':'queue';
          }
          // One connection for the whole project: shown next to the project's settings, not under each country.
          const progress=cachedAdminProgress();
          state.view.admin={connected:adminConfigured(zrobeeRepo),sync:progress?.countries||[],progress};
        }
        return json(addProjectTabs(db,state,projectWebBusy));
      }
      // The admin pairing progress alone: polled every few seconds while the panel's copy of the admin fills.
      if(url.pathname==='/api/zrobee/admin-progress'){
        return json({connected:adminConfigured(zrobeeRepo),progress:cachedAdminProgress()});
      }
      // Health of the panel itself: freezes, threads, the catalogue's write-ahead log, queues, recent problems.
      if(url.pathname==='/api/health/detail'){
        const hour=Date.now()-3600000,lastHour=freezes.filter(f=>f.at>=hour);
        let pendingImports=null;
        if(!healthQueues||Date.now()-healthQueues.at>60000){
          const q={at:Date.now(),websites:healthQueues?.websites??null,recheck:null};
          // Counted in the catalogue thread; the answer lands in the next look at the health dialog.
          void inCatalogWorker('queue').then(r=>{q.websites=r.websites;}).catch(()=>{});
          try{q.recheck=db.prepare("select count(*) n from web_recheck where status='pending'").get().n;}catch{/* busy */}
          healthQueues=q;
        }
        const webQueue=healthQueues.websites,recheckQueue=healthQueues.recheck;
        try{pendingImports=(await readdir(join(workDir,'pending'))).filter(n=>n.endsWith('.json')).length;}catch{/* none */}
        return json({at:Date.now(),uptime:Math.round(process.uptime()),
          freezes:{lastHour:lastHour.length,longestMs:Math.max(0,...lastHour.map(f=>f.ms)),last:freezes.at(-1)||null},
          threads:{work:Boolean(workWorker),catalog:Boolean(catalogWorker),read:Boolean(readWorker)},
          catalogWal,queues:{websites:webQueue,recheck:recheckQueue,importFiles:pendingImports},
          problems:recentProblems.slice(-12).reverse()});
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
      // Where in the country the contacts are (squares of ~30 km), computed in the catalogue thread.
      if(url.pathname==='/api/zrobee/geo'){
        const country=url.searchParams.get('country')||'',service=url.searchParams.get('service')||'';
        if(!adminCountries.includes(country))return json({error:'Neplatná země.'},400);
        const categories=loadLibrary().categories.map(({id,category})=>({id,category}));
        if(service&&!categories.some(c=>c.id===service))return json({error:'Neznámá podkategorie.'},400);
        return json(await inCatalogWorker(service?'geoService':'geo',{country,categories,service}));
      }
      if(url.pathname==='/api/zrobee/import-preview'){
        const country=url.searchParams.get('country')||'';
        if(!importCountries.includes(country))return json({error:'Import do adminu zatím umí jen Rakousko a Srbsko (trhy, které Zrobee vede).'},400);
        const byId=new Map(loadLibrary().categories.map(c=>[c.id,c.name]));
        const rows=await inCatalogWorker('importPreview',{country,limit:10});
        return json(rows.map(r=>({...r,obory:[...(r.anchor_ids||[]),...(r.web_ids||[])].map(id=>byId.get(id)).filter(Boolean)})));
      }
      if(url.pathname==='/api/zrobee/places'){
        const country=url.searchParams.get('country')||'';
        if(!adminCountries.includes(country))return json({error:'Neplatná země.'},400);
        const catalog=loadLibrary(),byId=new Map(catalog.categories.map(c=>[c.id,c]));
        const service=url.searchParams.get('service')||'',query=(url.searchParams.get('q')||'').trim().slice(0,80),group=url.searchParams.get('group')||'';
        const services=group?catalog.categories.filter(c=>c.category===group).map(c=>c.id):null;
        const rows=(await inCatalogWorker('places',{country,service,services,query})).map(r=>({company:r.name,email:r.email||r.web_email,phone:r.phone||r.web_phone,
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
      const rawMapCsv=url.pathname.match(/^\/export\/atmosferi\/maps\/([A-Z]{2})\.csv$/);
      if (rawMapCsv) {
        const country=rawMapCsv[1];
        res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="bing-maps-'+country+'.csv"'});
        for (const chunk of mapCardsCsv(db,country)) {
          if (res.destroyed) break;
          if (!res.write(chunk)) {
            await new Promise(resolve=>{
              const ready=()=>{res.off('close',ready);res.off('drain',ready);resolve();};
              res.once('drain',ready);res.once('close',ready);
            });
          }
        }
        res.end();return;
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
      if (url.pathname === '/api/plan') {
        const options=Object.fromEntries(url.searchParams);
        return json(await readView('plan',options,()=>({ ...snapshot(db, options), states })));
      }
      if (url.pathname === '/api/imports') return json(await importActivity(Math.max(0, parseInt(url.searchParams.get('page'), 10) || 0)));
      if (url.pathname === '/api/scope') return json(scopeConfig(db));
      if (url.pathname === '/api/history') {
        const before=url.searchParams.get('before');
        return json(await readView('history',{before},()=>history(db, before)));
      }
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
      expireCoverage(country);
      const entry=zrobeeCoverage(country);
      await entry.pending;
      if(!entry.data)return json({error:'Pokrytí se nepodařilo načíst.'},503);
      // Search where the map is grey: every subcategory covering < 60 % of the territory is looked for (Bing Maps,
      // local names) in the busiest towns of the country that still have none of it, three towns per subcategory.
      const plan=await inCatalogWorker('gapPlan',{country,categories:catalog.categories.map(({id,name,category})=>({id,name,category})),threshold:60,perService:3});
      if(plan.length){
        const result=createPlanProfiles(db,catalog,{country,plan});
        kick('map');
        return json(result);
      }
      // No town names yet (no catalogue): subcategories with no firm at all, in the largest towns as before.
      const services=gapServices(entry.data);
      const abroad=!largestCities[country];
      const result=createGapProfiles(db,catalog,{country,services,...(abroad?{cities:topCities(zrobeeDb,country,5),engine:'bingmaps'}:{})});
      if(abroad)kick('map');
      kick('library');
      return json({...result,services:services.length});
    }
    if(req.method==='POST' && url.pathname==='/api/zrobee/admin-connect') {
      // Connect the Zrobee admin once: the key the Supabase CLI already has, or one pasted here.
      const body=await input(req);
      const key=body.key?String(body.key):await keyFromCli();
      if(!key)return json({error:'Klíč se nepodařilo získat automaticky. Vlož service_role (secret) klíč ze Supabase.',needKey:true},409);
      try{await inCatalogWorker('storeKey',{key});}catch(error){return json({error:error.message,needKey:true},400);}
      expireCoverage();setTimeout(()=>void adminTick(),500);
      return json({ok:true});
    }
    if(req.method==='POST' && url.pathname==='/api/zrobee/import') {
      const {country,action}=await input(req);
      if(!importCountries.includes(country))return json({error:'Import do adminu zatím umí jen Rakousko a Srbsko (trhy, které Zrobee vede).'},400);
      expireCoverage(country);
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
      if(body.action==='start' || body.action==='repeat') kick('library');
      return json({ok:true});
    }
    if(req.method==='POST'&&url.pathname==='/api/custom-projects/schema'){
      const body=await input(req);
      const tables=await adminSchema(body.url,String(body.key||'').trim());
      return json(tables.map(t=>({...t,guess:guessColumns(t.columns)})));
    }
    if(req.method==='POST'&&url.pathname==='/api/custom-projects'){
      const created=await createProject(db,await input(req));
      checkProjectCatalogs();kick('projectWeb',5000);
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
      if(p.on){checkProjectCatalogs();kick('projectWeb');}
      return json({ok:true});
    }
    if(customProject&&!customPath[2]&&req.method==='DELETE'){
      await input(req);workWorker?.postMessage({close:true});await delay(500);deleteProject(db,customProject.slug);projectDbs.get(customProject.slug)?.close();projectDbs.delete(customProject.slug);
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
        if (body.on===true) kick('library');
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

server.listen(0,'127.0.0.1',()=>{
  gateway.postMessage({port:server.address().port});
  console.log('Atmosferi · sběr kontaktů http://'+host+'/');
});

let refreshWorker;
function checkCatalogs() {
  if(process.env.DASHBOARD_SMOKE)return; // start test: no background work
  doing('checkCatalogs');
  if (refreshWorker) return;
  refreshWorker = spawn(process.execPath,[fileURLToPath(new URL('./refresh-lead-catalogs.mjs',import.meta.url))],
    {windowsHide:true,stdio:['ignore','pipe','pipe']});
  childLog(refreshWorker);
  refreshWorker.on('error', error => console.error('Obnova katalogu:',error.message));
  refreshWorker.on('close', () => { refreshWorker = null; });
}
server.once('listening',()=>{prepareCatalogIndexes();checkCatalogs();});
server.once('listening',()=>setTimeout(checkProjectCatalogs,15000));
// One shared map browser: Atmosferi's municipality scans and the gap searches abroad (Zrobee and wizard
// projects) take turns, one page at a time, so neither closes the browser under the other.
// Watchdog: while Atmosferi is switched on, a collector without a heartbeat is restarted (at most every 3 minutes).
async function collectorWatchdog(){
  doing('collectorWatchdog');
  const {paused,phase}=collectorStatus(db);
  if(paused || !['offline','error'].includes(phase) || Date.now()-lastCollectorStart<180000) return;
  console.log('Sběrač Atmosferi nehlásí stav ('+phase+'), spouštím úlohu znovu.');
  await startCollector();
}
server.once('listening',()=>setTimeout(()=>void collectorWatchdog(),20000));

// Re-check every website where an earlier version of the contact logic found nothing.
server.once('listening',()=>void indexLeads({force:true}));

// Zrobee catalogue: visit business websites for e-mails and the services they list, while Zrobee is on.

// Zrobee admin mirror: which businesses the admin already has, per switched-on catalogue country (read-only).
let adminBusy=false;
async function adminTick(){
  doing('adminTick');
  if(adminBusy)return;
  adminBusy=true;
  try{
    if(!adminConfigured(zrobeeRepo))return;
    const {zrobee}=projectSettings(db,zrobeeCountries());
    const countries=zrobee.countries.filter(c=>adminCountries.includes(c));
    // In the catalogue thread: one request for all countries (a full re-read of one country at a time, monthly).
    const result=await inCatalogWorker('syncAll',{repo:zrobeeRepo,countries});
    if(result.error)console.error('Admin Zrobee:',result.error);
    // A country still being read for the first time (e.g. just switched on): continue in a minute, page by page.
    if(result.pending || result.error)setTimeout(()=>void adminTick(),60000).unref();
    for(const country of countries){
      const linked=result.linked?.[country];
      if(linked!=null){
        expireCoverage(country);
        if(result.changed.includes(country)||linked)console.log(JSON.stringify({source:'Admin Zrobee',country,changed:result.changed.includes(country),linked}));
      }
    }
  }catch(error){console.error('Admin Zrobee:',error.message);}
  finally{adminBusy=false;}
}
server.once('listening',()=>setTimeout(()=>void adminTick(),20000));
server.once('listening',()=>setTimeout(startWork,3000));
// E-mail upozornění (nejvýš jedno stejného druhu za 6 h): pád panelu, chyba importu, stojící sběr, dlouhé zamrznutí.
function panelAlert(kind,predmet,text){
  // Also callable from the freeze monitor while the panel is still starting: never throws.
  try{
    if(process.env.DASHBOARD_SMOKE||!adminConfigured(zrobeeRepo))return;
    void inCatalogWorker('alert',{repo:zrobeeRepo,kind,predmet,text}).then(r=>{if(r?.sent)console.log('Upozornění odesláno: '+predmet);})
      .catch(error=>console.error('Upozornění ('+kind+'):',error.message));
  }catch{/* the catalogue thread is not up yet */}
}

server.once('listening',()=>setTimeout(()=>{
  try{
    const file=join(workDir,'last-exit.json'),last=JSON.parse(readFileSync(file,'utf8'));renameSync(file,file+'.reported');
    // The supervisor writes this file only for a real crash, not for the restart command.
    panelAlert('pad','Panel spadl a znovu naběhl','Panel skončil '+new Date(last.at).toLocaleString('cs-CZ')+' po '+Math.round(last.uptime/60000)+' min běhu.\n\nDůvod: '+last.reason+'\n\nHlídač ho spustil znovu, teď běží.');
  }catch{/* no crash since the last start */}
},60000));
setInterval(()=>{
  const {zrobee,atmosferi}=projectSettings(db,zrobeeCountries());
  if(!(zrobee.on||atmosferi.on))return;
  if(!workWorker)panelAlert('sber','Sběr stojí','Vlákno sběru neběží. Panel se ho pokouší znovu spustit každých 30 s; podrobnosti v Zdraví panelu a v dashboard-node.log.');
  else if(Date.now()-lastWorkBeat>60*60000)panelAlert('sber','Sběr hodinu nic neudělal','Za poslední hodinu nedokončil sběr žádnou práci (hledání, mapy, weby). Podívej se do Zdraví panelu.');
},10*60000).unref();
// Daily housekeeping: collector logs older than 14 days go; once a week a copy of both databases
// (consistent snapshots via VACUUM INTO in the catalogue thread) goes to lead-finder/backups, two kept.
async function housekeeping(){
  if(process.env.DASHBOARD_SMOKE)return;
  try{
    for(const name of await readdir(workDir)){
      if(!/^collector-\d{4}-\d{2}-\d{2}(-utf8)?\.log$/.test(name))continue;
      const file=join(workDir,name);
      if(Date.now()-(await stat(file)).mtimeMs>14*86400000)await unlink(file).catch(()=>{});
    }
  }catch(error){console.error('Úklid logů:',error.message);}
  try{
    const folder=join(workDir,'..','backups');await mkdir(folder,{recursive:true});
    const copies=(await readdir(folder)).filter(n=>/^\d{4}-\d{2}-\d{2}-(plan|zrobee-catalog)\.sqlite$/.test(n)).sort();
    const last=copies.at(-1)?.slice(0,10);
    if(last&&Date.now()-Date.parse(last)<7*86400000)return;
    const day=new Date().toISOString().slice(0,10);
    for(const name of ['plan','zrobee-catalog'])await inCatalogWorker('backup',{source:join(workDir,name+'.sqlite'),target:join(folder,day+'-'+name+'.sqlite')});
    const days=[...new Set([...copies.map(n=>n.slice(0,10)),day])].sort();
    for(const old of days.slice(0,-2))for(const name of ['plan','zrobee-catalog'])await unlink(join(folder,old+'-'+name+'.sqlite')).catch(()=>{});
    console.log('Záloha databází: '+day+' (lead-finder/backups).');
  }catch(error){console.error('Záloha databází:',error.message);}
}
server.once('listening',()=>setTimeout(()=>void housekeeping(),10*60000));
setInterval(()=>void housekeeping(),24*3600000).unref();
// Start test (test-dashboard-start.mjs): the module loaded, the server answers through its gateway → exit 0.
if(process.env.DASHBOARD_SMOKE)server.once('listening',()=>setTimeout(async()=>{
  try{const r=await fetch('http://127.0.0.1:'+port+'/api/health',{headers:{Host:'127.0.0.1:'+port},signal:AbortSignal.timeout(5000)});
    process.stdout.write(r.ok?'SMOKE OK\n':'SMOKE HTTP '+r.status+'\n');process.exit(r.ok?0:1);}
  catch(e){process.stdout.write('SMOKE FAIL '+e.message+'\n');process.exit(1);}
},1500));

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
  // Bring the mirror up to date right before sending, so nothing the admin already has goes again.
  await adminTick();
  let blocked;
  try{blocked=importBlocked(country);}catch(error){blocked='Katalog je právě zaneprázdněný ('+error.message+'), zkusí se znovu.';}
  if(blocked)return {error:blocked};
  importBusy=country;
  try{
    const result=await inCatalogWorker('import',{repo:zrobeeRepo,country,trigger}).catch(error=>({error:error.message,sent:0,inserted:0,merged:0}));
    console.log(JSON.stringify({source:'Import do adminu Zrobee',country,trigger,...result}));
    if(result.error&&trigger==='night')panelAlert('import','Noční import do adminu selhal',countryLabelCs(country)+': '+result.error+'\n\nOdesláno '+result.sent+' firem, nových '+result.inserted+', doplněných '+result.merged+'.');
    return result;
  }finally{importBusy=null;expireCoverage(country);setTimeout(()=>void adminTick(),5000);}
}
setInterval(()=>{
  const {zrobee}=projectSettings(db,zrobeeCountries());
  if(!zrobee.on || importBusy || adminBusy)return;
  let waiting=false;
  for(const country of importCountries){
    if(!zrobee.countries.includes(country))continue;
    try{
      if(!importDue(zrobeeDb,country))continue;
      if(importBlocked(country)){waiting=true;continue;}
    }catch{continue;}
    void importTick(country).catch(error=>console.error('Import do adminu:',error.message));return;
  }
  if(waiting)void adminTick();
},5*60000).unref();
// Hourly is enough: the import refreshes the mirror right before it sends anything.
setInterval(()=>void adminTick(),60*60000).unref();
setInterval(()=>void collectorWatchdog(),60000).unref();
setInterval(checkCatalogs,5*60000).unref();
