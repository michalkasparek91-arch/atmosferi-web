import {qualifiedSearch,markSharedPhones} from './lead-quality.mjs';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { csvCell, search } from '../find-business-leads.mjs';
import { findSiteContact, hostKey, websiteUrl } from './business-lead-web.mjs';
import { markets } from './business-lead-markets.mjs';
import { scanMap } from '../map-browser/scan.mjs';
import {initWebChecks,saveWebChecks,recentWebChecks,replayInput,phraseClassifier} from './scraper-checks.mjs';

const repo = resolve(process.env.ZROBEE_REPO || fileURLToPath(new URL('../../../zrobee/',import.meta.url)));
export const zrobeeRepo = repo;
export const locales = {CZ:'cs-CZ', SK:'sk-SK', AT:'de-AT', DE:'de-DE', HU:'hu-HU', US:'en-US', CH:'de-CH', PL:'pl-PL', GB:'en-GB', FR:'fr-FR',
  RS:'sr-RS', HR:'hr-HR', SI:'sl-SI', BA:'bs-BA', ME:'sr-ME', MK:'mk-MK', RO:'ro-RO', BG:'bg-BG', GR:'el-GR', SE:'sv-SE', NO:'nb-NO', DK:'da-DK',
  FI:'fi-FI', NL:'nl-NL', BE:'nl-BE', LU:'fr-LU', IE:'en-IE', IT:'it-IT', ES:'es-ES', PT:'pt-PT', LT:'lt-LT', LV:'lv-LV', EE:'et-EE'};
// Germany uses the Austrian German labels with the words that differ in Germany replaced.
const germanWords = [[/Installateur \(Gas, Wasser, Heizung\)/g,'Sanitär- und Heizungsinstallateur'],[/Installateur Notdienst \(Gebrechendienst\)/g,'Sanitär-Notdienst'],
  [/Rauchfangkehrer \(Kehrung & Befund\)/g,'Schornsteinfeger'],[/Rauchfang/g,'Schornstein'],[/Karosseriespengler/g,'Karosseriebauer'],[/Bauspengler/g,'Bauklempner'],
  [/Spengler/g,'Klempner'],[/Maler & Anstreicher/g,'Maler & Lackierer'],[/Pickerl-Vorbereitung \(§ 57a Überprüfung\)/g,'TÜV-Vorbereitung (Hauptuntersuchung)'],
  [/Stiegenhaus/g,'Treppenhaus'],[/ \(Gamat\)/g,''],[/Jänner/g,'Januar']];
export function zrobeeLabel(category,country) {
  if(country==='DE'){
    let label=category.labels?.['de-DE'] || category.labels?.['de-AT'];
    if(label) { for(const [pattern,word] of germanWords) label=label.replace(pattern,word); return label; }
  }
  const locale=locales[country], labels=category.labels||{};
  // German-speaking Switzerland uses the Austrian labels; Bosnia, Montenegro and Croatia the Serbian (Latin) ones.
  // Elsewhere abroad English is the fallback: a Czech word never finds anything in a foreign search engine.
  return labels[locale] || (country==='CH' && labels['de-AT']) || (['BA','ME','HR'].includes(country) && labels['sr-RS'])
    || (['CZ','SK'].includes(country) ? category.name : labels['en-US'] || category.name);
}
const deno = process.env.ZROBEE_DENO || join(repo,'deno.exe');
const direct = new Set(['worker','sk','hu','mindenuzlet','osm-services']);
const names = {worker:'Firmy.cz',sk:'Azet',at:'Herold',hu:'Maďarský katalog',mindenuzlet:'MindenÜzlet',
  'osm-services':'OpenStreetMap',nrpp:'NRPP', 'us-wa-bulk':'Washington · hromadný registr'};
const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}); };
const fold = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const countryOf = id => id==='worker'?'CZ':id==='mindenuzlet'?'HU':id==='nrpp'?'US':id.startsWith('us-')?'US':id==='osm-services'?'Více zemí':id.split('-').at(-1).toUpperCase();

export function zrobeeCatalog(root=repo) {
  const data = join(root,'scripts','data');
  const categories = JSON.parse(readFileSync(join(data,'contact-discovery-taxonomy.json'),'utf8'));
  const rules = JSON.parse(readFileSync(join(data,'website-service-catalog.json'),'utf8'));
  const byName = new Map(rules.map(rule => [rule.name,rule.phrases]));
  const native = readdirSync(join(root,'scripts')).filter(file=>/^local-scrape-[a-z0-9-]+\.ts$/.test(file)).map(file=>{
    const id=file.slice(13,-3);
    return {id,title:names[id] || id.replaceAll('-',' '),file,country:countryOf(id),direct:direct.has(id),
      // Unknown new Deno entries require a declared contract before launch.
      available: direct.has(id) || ['at','branchen-at','ceg-hu','dasschnelle-at','firmenfreund-at','firmenwebseiten-at','gsol-at',
        'nrpp','stadtkarte-at','szakkatalogus-hu','tudakozobazis-hu','us-aappsa','us-ca','us-chicago','us-nyc-dob','us-tx','us-wa','us-wa-bulk'].includes(id)};
  });
  for(const item of native) {
    const limit=item.id==='osm-services'?[]:['--limit=1'];
    item.write=item.direct?limit:[...limit,'--apply'];
    if(!item.direct) item.preview=limit;
    if(['hu','mindenuzlet'].includes(item.id)) item.preview=['--limit=1','--dry-run'];
  }
  const manifest=JSON.parse(readFileSync(new URL('../zrobee-sources.json',import.meta.url),'utf8'));
  for(const item of manifest) {
    if(!/^[a-z0-9-]+$/.test(item.id) || !/^(?:local-|capture-)[a-z0-9-]+\.ts$/.test(item.file) ||
        native.some(s=>s.id===item.id) || ![item.preview,item.write].filter(Boolean).every(args=>Array.isArray(args) && args.every(a=>typeof a==='string'))) throw Error('Neplatná definice zdroje Zrobee.');
    native.push({...item,available:existsSync(join(root,'scripts',item.file))});
  }
  // Short local search terms (Serbian, Swedish, Norwegian) live next to this script, keyed by subcategory id.
  const local=JSON.parse(readFileSync(new URL('../zrobee-local-terms.json',import.meta.url),'utf8'));
  return {categories:categories.map(c=>({...c,labels:{...(local[c.id]||{}),...(c.labels||{})},phrases:byName.get(c.name) || [c.name]})), native, countries:Object.keys(locales),
    envReady:existsSync(join(root,'.env')),denoReady:existsSync(deno)};
}

export function initLibrary(db) {
  initWebChecks(db);
  db.exec(`create table if not exists scraper_profiles(id integer primary key,name text not null,config text not null unique,
    enabled integer not null default 0, next_at integer not null default 0, message text);
    create table if not exists scraper_tasks(profile integer, service text, term text not null, cursor text,
    pages integer not null default 0,done integer not null default 0,primary key(profile,service));
    create table if not exists scraper_seen(profile integer,service text,host text,primary key(profile,service,host));
    create table if not exists scraper_pages(profile integer,service text,signature text,primary key(profile,service,signature));
    create table if not exists scraper_results(profile integer,service text,host text,company text,email text,phone text,
    website text,city text,evidence text,primary key(profile,service,host));
    create table if not exists scraper_runs(id integer primary key,profile integer,at integer,status text,detail text,pid integer);
    create table if not exists scraper_native_metrics(run integer primary key,before_stats text,after_stats text,inserted integer);
    create table if not exists scraper_web_counts(run integer,reason text,n integer,primary key(run,reason));`);
}
function transaction(db,fn) {
  db.exec('begin immediate');
  try { const result=fn(); db.exec('commit'); return result; }
  catch (error) { db.exec('rollback'); throw error; }
}
const clean = (s,max) => typeof s==='string' && s.trim().length<=max && !/[\x00-\x1f]/.test(s) ? s.trim() : '';
export function saveProfile(db,input,catalog) {
  const name=clean(input.name,100);
  if (!name) fail('Zadej název profilu.');
  let config, selected=[];
  if (input.native) {
    const adapter=catalog.native.find(s=>s.id===input.native && s.available);
    if (!adapter) fail('Tento zdroj nemá podporovaný způsob spuštění.');
    if (!['preview','write'].includes(input.mode) || !Array.isArray(adapter[input.mode])) fail('Ověř cílový režim originálu.');
    config={native:adapter.id,mode:input.mode};
  } else {
    const {country,engine}=input;
    const city=clean(input.city,120),keyword=clean(input.keyword,120);
    if (!city || !Object.hasOwn(locales,country) || !['bing','seznam'].includes(engine)) fail('Vyber zemi, město a vyhledávač.');
    selected=catalog.categories.filter(c=>(!input.group || c.category===input.group) && (!input.service || c.id===input.service));
    if (!selected.length || (keyword && selected.length!==1)) fail('Vlastní výraz patří k jedné vybrané podkategorii.');
    config={country,city,engine,group:input.group || '',service:input.service || '',keyword};
  }
  return transaction(db,()=>{
    const json=JSON.stringify(config);
    db.prepare('insert into scraper_profiles(name,config) values(?,?) on conflict(config) do update set name=excluded.name').run(name,json);
    const {id}=db.prepare('select id from scraper_profiles where config=?').get(json);
    const add=db.prepare('insert or ignore into scraper_tasks(profile,service,term) values(?,?,?)');
    for(const c of selected) add.run(id,c.id,config.keyword || zrobeeLabel(c,config.country));
    return id;
  });
}

function nativeStats(native) {
  const folders={at:'at-scrape',hu:'hu-scrape','011info':'011info-rs/import'};
  const folder=folders[native] || native;
  const file=join(repo,'artifacts',folder,'status.json');
  try {
    const status=JSON.parse(readFileSync(file,'utf8'));
    const totals=Object.fromEntries(['processed','inserted','merged','skipped'].filter(k=>Number.isSafeInteger(status[k])).map(k=>[k,status[k]]));
    return {totals,pid:status.pid,at:statSync(file).mtimeMs};
  } catch {return null;}
}

export function libraryState(db) {
  const profiles=db.prepare(`select p.*,(select count(*) from scraper_tasks where profile=p.id) total,
    (select count(*) from scraper_tasks where profile=p.id and done=1) done,
    (select count(*) from ${qualifiedSearch} where profile=p.id) results from scraper_profiles p where json_extract(p.config,'$.project') is null order by id desc`).all()
    .map(p=>({...p,config:JSON.parse(p.config)}));
  const since=Date.now()-86400000;
  const outcomes=db.prepare('select reason as outcome,sum(n) n from scraper_web_counts c join scraper_runs r on r.id=c.run where r.at>=? group by reason').all(since);
  const runs=db.prepare('select r.*,p.name,p.config,m.after_stats,m.inserted from scraper_runs r join scraper_profiles p on p.id=r.profile left join scraper_native_metrics m on m.run=r.id order by r.id desc limit 30').all();
  for(const run of runs) {
    const {native}=JSON.parse(run.config);
    delete run.config;
    if(!native) continue;
    const stats=run.after_stats ? JSON.parse(run.after_stats) : run.status==='nativeRunning' ? nativeStats(native) : null;
    if(stats?.at>=run.at && (!stats.pid || stats.pid===run.pid)) run.sourceTotals=stats.totals;
    delete run.after_stats;
    if(run.status==='nativeRunning' && run.pid) {
      try {process.kill(run.pid,0);} catch(error) {
        if(error.code==='ESRCH') {
          run.status='interrupted'; run.detail='Proces skončil bez potvrzení výsledku.';
          db.prepare('update scraper_runs set status=?,detail=? where id=?').run(run.status,run.detail,run.id);
        }
      }
    }
  }
  const nativeInserted=db.prepare('select sum(inserted) as n from scraper_native_metrics').get().n;
  return {profiles,runs,outcomes,nativeInserted,webChecks:recentWebChecks(db,'zrobee'),errors:db.prepare("select count(*) n from scraper_runs where status in ('failed','interrupted') and at>=?").get(since).n};
}
function record(db,id,status,detail) {
  return db.prepare('insert into scraper_runs(profile,at,status,detail) values(?,?,?,?)').run(id,Date.now(),status,detail).lastInsertRowid;
}

export function changeProfile(db,id,action,catalog) {
  const profile=db.prepare('select * from scraper_profiles where id=?').get(id);
  if (!profile) fail('Profil nebyl nalezen.',404);
  const config=JSON.parse(profile.config);
  if(config.native) {
    if (action!=='start') fail('Originál se spouští jako samostatná úloha.');
    return startNative(db,profile,config,catalog);
  }
  if(!['start','pause','repeat'].includes(action)) fail('Neplatná akce.');
  transaction(db,()=>{
    if(action==='repeat'){
      if(profile.enabled) fail('Nejdřív pozastav tento profil.');
      db.prepare('delete from scraper_pages where profile=?').run(id);
      db.prepare('delete from scraper_seen where profile=?').run(id);
      db.prepare('update scraper_tasks set done=0,pages=0,cursor=null where profile=?').run(id);
    } else if(action==='start' && !db.prepare('select 1 from scraper_tasks where profile=? and done=0').get(id)) fail('Tento průchod už skončil. Použij nový průchod.');
    db.prepare('update scraper_profiles set enabled=?,next_at=?,message=null where id=?')
      .run(Number(action!=='pause'),action==='pause'?profile.next_at:0,id);
  });
}

function startNative(db,profile,config,catalog) {
  const item=catalog.native.find(s=>s.id===config.native && s.available);
  if(!item || !catalog.denoReady) fail('Chybí originální skript nebo deno.exe v projektu Zrobee.');
  if(config.mode==='write' && !catalog.envReady) fail('Pro zápis chybí místní konfigurace Zrobee (.env).');
  const active=db.prepare("select id,pid from scraper_runs where status='nativeRunning'").all();
  for(const run of active){
    try {process.kill(run.pid,0);}
    catch(error){if(error.code!=='ESRCH') throw error;db.prepare("update scraper_runs set status='interrupted',detail='Proces již neběží.' where id=?").run(run.id);continue;}
    fail('Jiný originální scraper už běží.',409);
  }
  const version=spawnSync(deno,['--version'],{encoding:'utf8',windowsHide:true,timeout:5000});
  const major=Number(/^deno (\d+)/.exec(version.stdout || '')?.[1]);
  if(!major) fail('Verzi Deno se nepodařilo zjistit.');
  const args=['run','--no-prompt','--no-lock',major===1?'--node-modules-dir=false':'--node-modules-dir=none','--allow-net','--allow-read','--allow-env',
    '--allow-write=artifacts,scraper-sk-errors.log,scraper-errors.log','--config=supabase/functions/deno.json'];
  if(config.mode==='write') args.push(major===1?'--env=.env':'--env-file=.env');
  if(item.id==='mindenuzlet') args.push('--unstable-kv');
  if(!Array.isArray(item[config.mode])) fail('Režim tohoto zdroje už není dostupný.');
  args.push('scripts/'+item.file,...item[config.mode]);
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(?:path|systemroot|windir|userprofile|localappdata|appdata|temp|tmp|homedrive|homepath|deno_dir)$/i.test(key)));
  const started=Date.now(), before=nativeStats(item.id);
  const child=spawn(deno,args,{cwd:repo,env,windowsHide:true,stdio:['ignore','ignore','pipe']});
  let diagnostic='';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data',chunk=>{ diagnostic=(diagnostic+chunk).slice(-8000); });
  const run=record(db,profile.id,'nativeRunning',item.title);
  db.prepare('insert into scraper_native_metrics(run,before_stats) values(?,?)').run(run,JSON.stringify(before));
  db.prepare('update scraper_runs set pid=? where id=?').run(child.pid ?? null,run);
  const finish=(status,detail)=>db.prepare("update scraper_runs set status=?,detail=? where id=? and status='nativeRunning'").run(status,detail,run);
  child.once('error',()=>finish('failed','Nepodařilo se spustit Deno.'));
  child.once('close',code=>{
    const after=nativeStats(item.id);
    if(after && after.at>=started && (!after.pid || after.pid===child.pid)) {
      const delta=after.totals.inserted-(before?.totals.inserted ?? 0);
      db.prepare('update scraper_native_metrics set after_stats=?,inserted=? where run=?')
        .run(JSON.stringify(after),config.mode==='write' && Number.isSafeInteger(delta) && delta>=0?delta:null,run);
    }
    const reasons=[[/AlreadyExists|already exists/i,'Zdroj má existující zámek.'],[/NotFound|cannot find|os error 2/i,'Chybí vstupní soubor nebo snímek registru.'],
      [/key|credential|unauthorized/i,'Chybí platné připojení ke Zrobee.'],[/permission|NotCapable/i,'Proces nemá potřebná oprávnění.'],[/timeout|network|connection/i,'Selhalo síťové připojení.']];
    const reason=reasons.find(([pattern])=>pattern.test(diagnostic))?.[1] || 'Zkontroluj stav originálu ve Zrobee.';
    finish(code===0?'done':'failed',code===0?'Originál dokončil běh.':'Kód '+code+' · '+reason);
  });
}

export async function runLibraryPage(db,catalog,{searchPage=search,crawl=findSiteContact,countries=null,project=''}={}) {
  // countries: project-level allow list (null = every country). project: '' = Zrobee, else a wizard project's slug.
  const job=db.prepare(`select p.id,p.config,t.service,t.term,t.cursor,t.pages from scraper_profiles p join scraper_tasks t on t.profile=p.id
    where p.enabled=1 and p.next_at<=? and t.done=0 and coalesce(json_extract(p.config,'$.engine'),'')<>'bingmaps' and coalesce(json_extract(p.config,'$.project'),'')=?
    and (? is null or json_extract(p.config,'$.country') in (select value from json_each(?)))
    order by p.next_at,p.id,t.pages,t.service limit 1`).get(Date.now(),project,countries&&JSON.stringify(countries),countries&&JSON.stringify(countries));
  if(!job) return;
  const cfg=JSON.parse(job.config), cat=catalog.categories.find(c=>c.id===job.service);
  try {
    if (!cat) throw Error(project?'Obor už v projektu není.':'Podkategorie už není v katalogu Zrobee.');
    const [language,,, ,contactPaths]=markets[cfg.country];
    const page=await searchPage(job.term+' "'+cfg.city+'"',cfg.country,language,cfg.engine,job.cursor,{pageable:true,widen:true});
    const signature=createHash('sha256').update(JSON.stringify(page.results.map(r=>r.url).sort())).digest('hex');
    const repeated=!!db.prepare('select 1 from scraper_pages where profile=? and service=? and signature=?').get(job.id,job.service,signature);
    const seen=new Set(), results=[], counts={}, checks=[];
    const phrases=[...new Set([cat.name,...(cat.phrases||[]),...Object.values(cat.labels||{}),...(cat.terms||[]),zrobeeLabel(cat,cfg.country)].filter(Boolean).map(fold))];
    const classify=phraseClassifier(phrases);
    const candidates=[];
    for (const result of repeated?[]:page.results){
      const url=websiteUrl(result.url); if(!url) continue;
      const host=hostKey(url);
      if(seen.has(host) || db.prepare('select 1 from scraper_seen where profile=? and service=? and host=?').get(job.id,job.service,host)) continue;
      seen.add(host);
      candidates.push({...result,url,title:result.title || '',country:cfg.country,type:'zrobee',targetCity:cfg.city,
        searchTerm:job.term,contactPaths,job:true});
    }
    const queue=candidates.values();
    async function verify() {
      for(const candidate of queue) {
        const lead=await crawl(candidate,{classify});
        const reason=candidate.webOutcome || (lead?.email?'email':lead?'phoneOnly':'noContact');
        checks.push({host:hostKey(candidate.url),term:job.term,city:cfg.city,outcome:reason,emailFound:candidate.webEmailFound,url:candidate.url.href,replay:{...replayInput(candidate,phrases),profile:job.id,service:job.service},evidenceUrl:lead?.email?.source || lead?.phone?.source});
        counts[reason]=(counts[reason] || 0)+1;
        if(candidate.webEmailFound) counts.foundEmail=(counts.foundEmail || 0)+1;
        if(lead) results.push(lead);
      }
    }
    await Promise.all(Array.from({length:Math.min(4,candidates.length)},verify));
    const cursor=page.results.length && !repeated ? page.nextCursor : null;
    transaction(db,()=>{
      saveWebChecks(db,'zrobee',checks);
      const add=db.prepare('insert or ignore into scraper_seen values(?,?,?)');
      for(const host of seen) add.run(job.id,job.service,host);
      for(const lead of results) saveProfileLead(db,job.id,job.service,lead);
      db.prepare('insert or ignore into scraper_pages values(?,?,?)').run(job.id,job.service,signature);
      db.prepare('update scraper_tasks set done=?,cursor=?,pages=pages+1 where profile=? and service=?').run(Number(!cursor),cursor??null,job.id,job.service);
      db.prepare('update scraper_profiles set next_at=?,message=null,enabled=enabled and exists(select 1 from scraper_tasks where profile=? and done=0) where id=?')
        .run(Date.now()+30000,job.id,job.id);
      const progress=page.sourceLimit?'Dosažen limit zdroje':repeated?'Zdroj zopakoval stránku':cursor?'Pokračování uloženo':'Zdroj nenabídl další stránku';
      const run=record(db,job.id,'page',cat.name+' · strana '+(job.pages+1)+' · výsledků '+page.results.length+' · nových webů '+seen.size+' · kontaktů '+results.length+' · '+progress);
      const counter=db.prepare('insert into scraper_web_counts values(?,?,?)');
      for(const [reason,n] of Object.entries(counts)) counter.run(run,reason,n);
    });
  } catch(error) {
    db.prepare('update scraper_profiles set message=?,next_at=? where id=?').run(error.message.slice(0,220),Date.now()+900000,job.id);
    record(db,job.id,'failed',error.message.slice(0,220));
  }
}

// Search profiles for subcategories that the catalogues and websites have not covered yet:
// one profile per large city, one task per missing subcategory, in the language of the country.
export const largestCities = {
  AT: ['Wien','Graz','Linz','Salzburg','Innsbruck','Klagenfurt am Wörthersee','Villach','Wels','Sankt Pölten','Dornbirn'],
  DE: ['Berlin','Hamburg','München','Köln','Frankfurt am Main','Stuttgart','Düsseldorf','Leipzig','Dortmund','Essen','Bremen','Dresden',
    'Hannover','Nürnberg','Duisburg','Bochum','Wuppertal','Bielefeld','Bonn','Münster'],
};
export function createGapProfiles(db,catalog,{country,services,cities=largestCities[country]||[],engine='seznam'}) {
  if(!Object.hasOwn(locales,country)) fail('Pro tuto zemi Zrobee nemá jazyk hledání.');
  if(!cities.length) fail('Katalog této země ještě nezná města. Počkej, až se načte, a zkus to znovu.');
  const byId=new Map(catalog.categories.map(c=>[c.id,c]));
  const chosen=services.filter(id=>byId.has(id));
  if(!chosen.length || !cities.length) return {profiles:0,tasks:0};
  return transaction(db,()=>{
    let profiles=0,tasks=0;
    const upsert=db.prepare('insert into scraper_profiles(name,config,enabled,next_at) values(?,?,1,0) on conflict(config) do update set enabled=1,message=null');
    const add=db.prepare('insert or ignore into scraper_tasks(profile,service,term) values(?,?,?)');
    for(const city of cities){
      const json=JSON.stringify({country,city,engine,group:'',service:'',keyword:'',gaps:true});
      upsert.run('Mezery · '+city,json);
      const {id}=db.prepare('select id from scraper_profiles where config=?').get(json);
      for(const service of chosen) tasks+=Number(add.run(id,service,zrobeeLabel(byId.get(service),country)).changes);
      profiles++;
    }
    return {profiles,tasks};
  });
}

// Territory-driven gap search: plan = [{city, services}] from the map (geoGapPlan) — each town gets only
// the subcategories missing in its own area. Bing Maps, local names of the subcategories.
export function createPlanProfiles(db,catalog,{country,plan,engine='bingmaps'}) {
  if(!Object.hasOwn(locales,country)) fail('Pro tuto zemi Zrobee nemá jazyk hledání.');
  const byId=new Map(catalog.categories.map(c=>[c.id,c]));
  return transaction(db,()=>{
    let profiles=0,tasks=0;const services=new Set();
    const upsert=db.prepare('insert into scraper_profiles(name,config,enabled,next_at) values(?,?,1,0) on conflict(config) do update set enabled=1,message=null');
    const add=db.prepare('insert or ignore into scraper_tasks(profile,service,term) values(?,?,?)');
    for(const {city,services:ids} of plan){
      const chosen=ids.filter(id=>byId.has(id));
      if(!chosen.length)continue;
      const json=JSON.stringify({country,city,engine,group:'',service:'',keyword:'',gaps:true});
      upsert.run('Mezery · '+city,json);
      const {id}=db.prepare('select id from scraper_profiles where config=?').get(json);
      for(const service of chosen){tasks+=Number(add.run(id,service,zrobeeLabel(byId.get(service),country)).changes);services.add(service);}
      profiles++;
    }
    return {profiles,tasks,services:services.size};
  });
}

// Bing Maps abroad: one map search per subcategory and city ("vodoinstalater Beograd Srbija").
// Every card is a placed business; its website is read for an e-mail, the card's phone is kept either way.
// Gentle on Bing: at most dailyCap map searches per country a day (all projects together), none at night.
export function mapBudget(db,{dailyCap=250,quiet=[1,6],now=new Date()}={}){
  const hour=now.getHours();
  if(hour>=quiet[0]&&hour<quiet[1]) return {quiet:true,spent:{}};
  const day=new Date(now);day.setHours(0,0,0,0);
  const spent=Object.fromEntries(db.prepare(`select json_extract(p.config,'$.country') country,count(*) n from scraper_runs r join scraper_profiles p on p.id=r.profile
    where r.at>=? and json_extract(p.config,'$.engine')='bingmaps' group by 1`).all(day.getTime()).map(r=>[r.country,r.n]));
  return {quiet:false,spent,full:Object.keys(spent).filter(c=>spent[c]>=dailyCap)};
}
export async function runMapPage(db,catalog,{scan=scanMap,crawl=findSiteContact,countries=null,project='',cards=15,budget=mapBudget(db)}={}) {
  if(budget.quiet) return;
  if(budget.full?.length) countries=(countries||Object.keys(locales)).filter(c=>!budget.full.includes(c));
  const job=db.prepare(`select p.id,p.config,t.service,t.term,t.pages from scraper_profiles p join scraper_tasks t on t.profile=p.id
    where p.enabled=1 and p.next_at<=? and t.done=0 and json_extract(p.config,'$.engine')='bingmaps' and coalesce(json_extract(p.config,'$.project'),'')=?
    and (? is null or json_extract(p.config,'$.country') in (select value from json_each(?)))
    order by p.next_at,p.id,t.service limit 1`).get(Date.now(),project,countries&&JSON.stringify(countries),countries&&JSON.stringify(countries));
  if(!job) return;
  const cfg=JSON.parse(job.config), cat=catalog.categories.find(c=>c.id===job.service);
  try {
    if (!cat) throw Error(project?'Obor už v projektu není.':'Podkategorie už není v katalogu Zrobee.');
    const [language,,, ,contactPaths]=markets[cfg.country];
    const url=new URL('https://www.bing.com/maps');
    url.search=new URLSearchParams({q:[job.term,cfg.city,new Intl.DisplayNames([language],{type:'region'}).of(cfg.country)].join(' '),setlang:language,cc:cfg.country});
    const found=[];
    const scanned=await scan(url,{save:async c=>{found.push(...c);},limit:6});
    const seen=new Set(), results=[], counts={}, checks=[], candidates=[];
    const known=db.prepare('select 1 from scraper_seen where profile=? and service=? and host=?');
    for(const card of found){
      const site=card.website && websiteUrl(/^https?:\/\//i.test(card.website)?card.website:'https://'+card.website);
      if(card.website && !site)continue;
      const host=site?hostKey(site):card.phone?'tel:'+card.phone.replace(/\D/g,''):card.email?'mail:'+card.email.toLowerCase():null;
      if(!host || seen.has(host) || known.get(job.id,job.service,host)) continue;
      seen.add(host);
      if(site && candidates.length<cards) candidates.push({card,url:site,title:card.name,country:cfg.country,type:'zrobee',targetCity:cfg.city,
        searchTerm:job.term,contactPaths,job:true,trustCatalog:true});
      else if(card.phone || card.email) results.push({company:card.name,email:card.email&&{value:card.email,source:'Bing Maps'},
        phone:card.phone&&{value:card.phone,source:'Bing Maps'},website:site?.origin??null,city:cfg.city,host});
    }
    const queue=candidates.values();
    async function verify() {
      for(const candidate of queue) {
        const lead=await crawl(candidate,{classify:()=>({term:''})});
        const reason=candidate.webOutcome || (lead?.email?'email':lead?'phoneOnly':'noContact');
        checks.push({host:hostKey(candidate.url),term:job.term,city:cfg.city,outcome:reason,emailFound:candidate.webEmailFound,url:candidate.url.href,
          replay:{...replayInput(candidate,[]),profile:job.id,service:job.service},evidenceUrl:lead?.email?.source || lead?.phone?.source});
        counts[reason]=(counts[reason] || 0)+1;
        if(candidate.webOutcome==='identity')continue;
        const phone=lead?.phone || (candidate.card.phone && {value:candidate.card.phone,source:'Bing Maps'});
        const email=lead?.email || (candidate.card.email && {value:candidate.card.email,source:'Bing Maps'});
        if(lead || phone || email) results.push({company:lead?.company || candidate.card.name,email,phone,website:lead?.website || candidate.url.origin,city:cfg.city,host:hostKey(candidate.url)});
      }
    }
    await Promise.all(Array.from({length:Math.min(4,candidates.length)},verify));
    transaction(db,()=>{
      saveWebChecks(db,'zrobee',checks);
      const add=db.prepare('insert or ignore into scraper_seen values(?,?,?)');
      for(const host of seen) add.run(job.id,job.service,host);
      const put=db.prepare(`insert into scraper_results values(?,?,?,?,?,?,?,?,?) on conflict(profile,service,host) do update set
        company=excluded.company,email=coalesce(excluded.email,email),phone=coalesce(excluded.phone,phone)`);
      for(const r of results) put.run(job.id,job.service,r.host,r.company,r.email?.value??null,r.phone?.value??null,r.website,r.city,
        r.email?.source || r.phone?.source || r.website || 'Bing Maps');
      db.prepare('update scraper_tasks set done=1,pages=pages+1 where profile=? and service=?').run(job.id,job.service);
      db.prepare('update scraper_profiles set next_at=?,message=null,enabled=enabled and exists(select 1 from scraper_tasks where profile=? and done=0) where id=?')
        .run(Date.now()+30000,job.id,job.id);
      const run=record(db,job.id,'page',cat.name+' · Bing Maps · firem '+found.length+' · nových '+seen.size+' · kontaktů '+results.length+' · e-mailů '+results.filter(r=>r.email).length);
      const counter=db.prepare('insert into scraper_web_counts values(?,?,?)');
      for(const [reason,n] of Object.entries(counts)) counter.run(run,reason,n);
    });
    return {term:job.term,city:cfg.city,status:scanned?.status,cards:found.length,contacts:results.length};
  } catch(error) {
    db.prepare('update scraper_profiles set message=?,next_at=? where id=?').run(error.message.split('\n')[0].slice(0,220),Date.now()+900000,job.id);
    record(db,job.id,'failed',error.message.split('\n')[0].slice(0,220));
    return {error:error.message};
  }
}

export function saveProfileLead(db,profile,service,lead) {
  db.prepare(`insert into scraper_results values(?,?,?,?,?,?,?,?,?) on conflict(profile,service,host) do update set
    company=excluded.company,email=coalesce(excluded.email,email),phone=coalesce(excluded.phone,phone),evidence=case when excluded.email is not null then excluded.evidence else evidence end`)
    .run(profile,service,hostKey(new URL(lead.website)),lead.company,lead.email?.value??null,
      lead.phone?.value??null,lead.website,lead.city,lead.email?.source || lead.phone?.source || lead.website);
}

export function profileCsv(db,id,catalog) {
  const byId=new Map(catalog.categories.map(c=>[c.id,c]));
  const profile=db.prepare('select config from scraper_profiles where id=?').get(id);
  if(!profile) fail('Profil nebyl nalezen.',404);
  const {country,engine}=JSON.parse(profile.config);
  const rows=db.prepare(`select r.*,t.term from ${qualifiedSearch} r join scraper_tasks t using(profile,service) where profile=? order by service,company`).all(id);
  return '\uFEFF'+[['ID podkategorie','Kategorie','Podkategorie','Firma','E-mail','Telefon','Web','Město','Země','Vyhledávač','Hledaný výraz','Zdroj kontaktu','Kontrola kontaktu'],
    ...markSharedPhones(rows,country).map(r=>[r.service,byId.get(r.service)?.category,byId.get(r.service)?.name,r.company,r.email,r.phone,r.website,r.city,country,engine,r.term,r.evidence,r.sharedPhone?'Sdílený telefon – ověřit firmu':''])]
    .map(row=>row.map(csvCell).join(';')).join('\r\n');
}
