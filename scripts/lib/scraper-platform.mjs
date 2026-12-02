import {qualifiedSearch,markSharedPhones} from './lead-quality.mjs';
import {control,collectorStatus,currentMunicipality,readProjectSetting,scopeConfig} from './de-agency-plan.mjs';
import {leadKinds} from './business-lead-taxonomy.mjs';
import {markets} from './business-lead-markets.mjs';
import {recheckStats} from './web-recheck.mjs';
import {leadCounts,catalogSources,engineName} from './lead-index.mjs';

export const zrobeeFallbackCountries=['CZ','SK','AT','DE','HU','US'];
const countryName=code=>markets[code]?.[1] || code;

// Until countries are picked by hand, Zrobee runs in the countries that already have a profile.
function zrobeeDefaultCountries(db,available){
  let used=[];
  try{used=db.prepare("select distinct json_extract(config,'$.country') c from scraper_profiles where json_extract(config,'$.country') is not null").all().map(r=>r.c);}
  catch{/* profiles table appears with the library */}
  const list=available.filter(c=>used.includes(c));
  return list.length?list:[...available];
}

// Project switches shared by the dashboard, the Zrobee page runner and the watchdog.
export function projectSettings(db,zrobeeAvailable=zrobeeFallbackCountries){
  const {paused}=control(db);
  const stored=readProjectSetting(db,'zrobee_countries');
  return {
    atmosferi:{on:!paused,countries:scopeConfig(db).active},
    zrobee:{on:!readProjectSetting(db,'zrobee_paused',false),
      countries:Array.isArray(stored)?stored.filter(c=>zrobeeAvailable.includes(c)):zrobeeDefaultCountries(db,zrobeeAvailable)},
  };
}

const qualityCache=new WeakMap();
function sourceQuality(db,since) {
  const cached=qualityCache.get(db);
  if (cached && Math.abs(cached.since-since)<60000) return cached;
  const checks=db.prepare(`with audits as (select json_extract(r.input,'$.country') country,
      case when json_extract(r.input,'$.datasets') in ('OpenStreetMap','Bing Maps') then json_extract(r.input,'$.datasets')
        else json_extract(r.input,'$.engine') end source,w.outcome,w.email_found
      from web_checks w join web_check_replays r on r.check_id=w.rowid where w.project='atmosferi' and w.at>=?)
    select country,source,count(*) checks,sum(email_found) raw,sum(outcome='email') qualified,
      sum(email_found and outcome='category') category,sum(email_found and outcome in ('city','country')) location,
      sum(outcome='phoneOnly') phone,sum(outcome='noContact') empty,
      sum(outcome in ('unreadable','timeout','access','robots','rateLimited','parseError')) inaccessible
    from audits group by country,source`).all(since).map(r=>({...r,source:engineName(r.source)}));
  const imports=db.prepare(`with batches as (select l.batch,min(l.country) country,min(l.source) source,r.inserted
    from import_receipts r join lead_index l using(batch) where r.confirmed>=? group by l.batch
    having count(distinct l.country)=1 and count(distinct l.source)=1)
    select country,source,sum(inserted) added from batches group by country,source`).all(since);
  const result={since,checks,imports};
  qualityCache.set(db,result);
  return result;
}

function atmosferiView(db,settings,now,since){
  const {kinds,paused}=control(db);
  const collector=collectorStatus(db,now);
  const running=kinds.length?currentMunicipality(db,kinds,now):null;
  const current=running?{name:running.name,done:running.done,total:running.total,
    country:db.prepare('select country from municipalities where ags=?').get(running.ags)?.country}:null;
  const slots=kinds.map(()=>'?').join(',')||"''";
  const terms=db.prepare(`select j.country,j.kind,j.term,count(*) total,sum(j.status='done' and j.due>?) done,
      sum(j.status='running') running,sum(j.status='retry') retry,coalesce(sum(j.fetched),0) checked,coalesce(sum(j.contacts),0) contacts
    from scoped_jobs j join municipalities m using(ags) where m.active=1 and m.enabled=1 and j.kind in (${slots})
    group by j.country,j.kind,j.term`).all(now,...kinds);
  const cities=db.prepare(`with c as (select j.country,j.ags,count(*) tasks,sum(j.status='done' and j.due>?) done
      from scoped_jobs j join municipalities m using(ags) where m.active=1 and m.enabled=1 and j.kind in (${slots}) group by j.country,j.ags)
    select country,count(*) total,sum(done=tasks) done from c group by country`).all(now,...kinds);
  const recent=db.prepare(`select j.country,h.term,coalesce(h.engine,'Neurčený zdroj') source,sum(h.fetched) checks,sum(h.contacts) contacts
    from run_history h join municipalities j using(ags) where h.finished>=? group by j.country,h.term,h.engine`).all(since);
  const engines=db.prepare(`select m.country,h.engine,count(*) queries,coalesce(sum(h.fetched),0) checked,coalesce(sum(h.contacts),0) contacts,
      sum(h.finished>=?) queries24,coalesce(sum(case when h.finished>=? then h.fetched end),0) checked24,max(h.finished) last
    from run_history h join municipalities m using(ags) where h.term<>'Overture Places' group by m.country,h.engine`).all(since,since);
  const stored=db.prepare(`select m.country,case when o.datasets in ('OpenStreetMap','Bing Maps') then o.datasets else 'Overture Places' end source,count(*) sites
    from overture_sites o join municipalities m using(ags) where o.eligible=1 group by 1,2`).all();
  const cardCounts=db.prepare(`with found as (select distinct m.country,b.id from bing_map_matches b join municipalities m using(ags))
    select f.country,count(*) cards,count(json_extract(p.card,'$.phone')) phones,count(json_extract(p.card,'$.email')) emails,
      count(json_extract(p.card,'$.description')) descriptions,count(json_extract(p.card,'$.category')) categories
    from found f join bing_map_places p using(id) group by f.country`).all();
  const scans=db.prepare(`select m.country,count(case when s.area<>'' then 1 end) areas,
    count(case when s.area<>'' and s.status='stable' then 1 end) stableAreas,
    count(case when s.status='stable' then 1 end) stable,
    count(case when s.status in ('error','limited') then 1 end) retry,
    sum(max(0,s.found-s.first_page)) beyondFirst
    from bing_map_scans s join municipalities m using(ags) join scoped_jobs j using(ags,kind,term)
    where m.enabled=1 and m.active=1 and j.kind in (${slots}) group by m.country`).all(...kinds);
  const quality=sourceQuality(db,since);
  let leads=[];
  try{leads=leadCounts(db);}catch{/* index not built yet */}
  const working=!paused && ['working','finishing'].includes(collector.phase);
  const countries=settings.countries.map(code=>{
    const c=cities.find(x=>x.country===code)||{total:0,done:0};
    const searchLeads=leads.filter(x=>x.country===code && !catalogSources.includes(x.source));
    const sum=(list,key)=>list.reduce((n,x)=>n+(x[key]||0),0);
    const rows=terms.filter(t=>t.country===code && t.term!=='Overture Places').map(t=>{
      const own=searchLeads.filter(x=>x.term===t.term),l={leads:sum(own,'leads'),added:sum(own,'added'),waiting:sum(own,'waiting')};
      const r=recent.filter(x=>x.country===code && x.term===t.term);
      return {term:t.term,kind:t.kind,kindName:leadKinds[t.kind]||t.kind,total:t.total,done:t.done,retry:t.retry,running:t.running>0,
        checked:t.checked,contacts:t.contacts,checked24:r.reduce((n,x)=>n+x.checks,0),leads:l.leads||0,added:l.added||0,waiting:l.waiting||0};
    }).sort((a,b)=>b.leads-a.leads||b.checked-a.checked);
    // Data sources, kept apart from the search terms: search engines, business catalogues, the rest.
    const byLeads=name=>{const own=leads.filter(x=>x.country===code && x.source===name);return {leads:sum(own,'leads'),added:sum(own,'added')};};
    const sources=[];
    for(const e of engines.filter(x=>x.country===code)){
      const name=engineName(e.engine);
      sources.push({group:'search',name,queries:e.queries,queries24:e.queries24,checked:e.checked,checked24:e.checked24,last:e.last,...byLeads(name)});
    }
    const catalogJob=terms.find(t=>t.country===code && t.term==='Overture Places');
    for(const name of catalogSources){
      const s=stored.find(x=>x.country===code && x.source===name);
      const cards=name==='Bing Maps'?cardCounts.find(r=>r.country===code)?.cards:undefined;
      if(s||cards||byLeads(name).leads)sources.push({group:'catalog',name,cards,fields:name==='Bing Maps'?cardCounts.find(r=>r.country===code):undefined,scans:name==='Bing Maps'?scans.find(x=>x.country===code):undefined,sites:s?.sites||0,...byLeads(name)});
    }
    for(const name of [...new Set(leads.filter(x=>x.country===code).map(x=>x.source))])
      if(!sources.some(s=>s.name===name))sources.push({group:'other',name,...byLeads(name)});
    for (const source of sources) {
      source.quality=quality.checks.find(r=>r.country===code && r.source===source.name);
      source.added24=quality.imports.find(r=>r.country===code && r.source===source.name)?.added || 0;
    }
    const catalog=catalogJob?{done:catalogJob.done,total:catalogJob.total,checked:catalogJob.checked}:null;
    const r=recent.filter(x=>x.country===code);
    let state=paused?'off':!c.total?'empty':c.done===c.total?'done':collector.phase==='offline'||collector.phase==='error'?'warn':
      working && current?.country===code?'run':'queue';
    const all=leads.filter(x=>x.country===code);
    return {code,name:countryName(code),cities:c.total,citiesDone:c.done,terms:rows,sources,catalog,state,current:current?.country===code?current:null,
      checked24:r.reduce((n,x)=>n+x.checks,0),contacts24:r.reduce((n,x)=>n+x.contacts,0),
      leads:sum(all,'leads'),added:sum(all,'added')};
  });
  const sources=new Map();
  for(const r of recent) sources.set(r.source,(sources.get(r.source)||0)+r.checks);
  const imported=db.prepare('select coalesce(sum(inserted),0) n from import_receipts where confirmed>=?').get(since).n;
  const checks=recent.reduce((n,x)=>n+x.checks,0),contacts=recent.reduce((n,x)=>n+x.contacts,0);
  const maps=db.prepare(`select (select count(*) from bing_map_places) cards,count(case when error is not null then 1 end) errors from bing_map_queries`).get();
  const pulse=hourly(db.prepare(`select cast((?-h.finished)/3600000 as integer) ago,sum(h.fetched) checks,sum(h.contacts) contacts
    from run_history h where h.finished>=? group by ago`).all(now,since));
  return {phase:collector.phase,heartbeat:collector.heartbeat,last:collector.last,current,countries,pulse,
    kpis:[['Nové v adminu',imported],['Prověřené weby',checks],['Nalezené kontakty',contacts],['Úspěšnost',checks?contacts/checks:null,'pct']],
    sources:[...sources].sort((a,b)=>b[1]-a[1]),maps};
}

// The last 24 hours hour by hour (oldest first): websites checked and contacts found, for the small curve on top.
function hourly(rows){
  const out=Array.from({length:24},()=>({checks:0,contacts:0}));
  for(const r of rows){const i=23-Math.min(23,Math.max(0,r.ago));out[i].checks+=r.checks||0;out[i].contacts+=r.contacts||0;}
  return out;
}

function zrobeeView(db,settings,now,since,catalog){
  const names=new Map((catalog?.categories||[]).map(c=>[c.id,{name:c.name,category:c.category}]));
  const rows=db.prepare(`select p.id,p.name,p.config,p.enabled,p.message,t.service,t.term,t.pages,t.done,
      (select count(*) from ${qualifiedSearch} r where r.profile=p.id and r.service=t.service) leads
    from scraper_profiles p left join scraper_tasks t on t.profile=p.id where json_extract(p.config,'$.project') is null order by p.id desc`).all();
  const traffic=db.prepare(`select r.profile,coalesce(json_extract(p.config,'$.engine'),'Původní zdroj') source,
      sum(case when c.reason!='foundEmail' then c.n else 0 end) checks,sum(case when c.reason in ('email','phoneOnly') then c.n else 0 end) contacts
    from scraper_runs r join scraper_profiles p on p.id=r.profile join scraper_web_counts c on c.run=r.id where r.at>=? and json_extract(p.config,'$.project') is null group by r.profile`).all(since);
  const lastRun=db.prepare('select max(at) at from scraper_runs where at>=?').get(since)?.at ?? null;
  const profiles=new Map();
  for(const r of rows){
    if(!profiles.has(r.id)){
      const cfg=JSON.parse(r.config);
      const t=traffic.find(x=>x.profile===r.id);
      const last=cfg.native?db.prepare('select status from scraper_runs where profile=? order by id desc limit 1').get(r.id)?.status:null;
      profiles.set(r.id,{id:r.id,name:r.name,country:cfg.country||'',city:cfg.city||'',native:Boolean(cfg.native),enabled:Boolean(r.enabled),
        message:r.message,nativeState:last,checked24:t?.checks||0,contacts24:t?.contacts||0,terms:[]});
    }
    if(r.service) profiles.get(r.id).terms.push({service:r.service,term:r.term,category:names.get(r.service)?.name||r.term,
      group:names.get(r.service)?.category||'',pages:r.pages,done:Boolean(r.done),leads:r.leads});
  }
  const list=[...profiles.values()];
  let active=0;
  for(const p of list){
    const allowed=settings.countries.includes(p.country);
    p.state=p.native?({nativeRunning:'run',done:'done',failed:'warn',interrupted:'warn'}[p.nativeState]||'queue'):
      p.message?'warn':!p.enabled?(p.terms.length && p.terms.every(t=>t.done)?'done':'off'):!settings.on||!allowed?'off':'run';
    if(!p.native && p.state==='run') active++;
  }
  const countries=settings.countries.map(code=>{
    const members=list.filter(p=>!p.native && p.country===code);
    const terms=members.flatMap(p=>p.terms);
    return {code,name:countryName(code),profiles:members,state:!settings.on?'off':members.some(p=>p.state==='run')?'run':members.length?'queue':'empty',
      termsTotal:terms.length,termsDone:terms.filter(t=>t.done).length,leads:terms.reduce((n,t)=>n+t.leads,0),
      checked24:members.reduce((n,p)=>n+p.checked24,0),contacts24:members.reduce((n,p)=>n+p.contacts24,0)};
  });
  const checks=traffic.reduce((n,x)=>n+x.checks,0),contacts=traffic.reduce((n,x)=>n+x.contacts,0);
  const sources=new Map();
  for(const t of traffic) sources.set(t.source,(sources.get(t.source)||0)+t.checks);
  const pulse=hourly(db.prepare(`select cast((?-r.at)/3600000 as integer) ago,
      sum(case when c.reason!='foundEmail' then c.n else 0 end) checks,sum(case when c.reason in ('email','phoneOnly') then c.n else 0 end) contacts
    from scraper_runs r join scraper_profiles p on p.id=r.profile join scraper_web_counts c on c.run=r.id
    where r.at>=? and json_extract(p.config,'$.project') is null group by ago`).all(now,since));
  return {phase:!settings.on?'paused':active?'working':'idle',active,heartbeat:lastRun,countries,natives:list.filter(p=>p.native),pulse,
    kpiNote:'Hledání · posledních 24 h',kpis:[['Výsledky hledání celkem',db.prepare(`select count(*) n from ${qualifiedSearch} r join scraper_profiles p on p.id=r.profile where json_extract(p.config,'$.project') is null`).get().n],['Prověřené weby',checks],['Nalezené kontakty',contacts],['Úspěšnost',checks?contacts/checks:null,'pct']],
    sources:[...sources].sort((a,b)=>b[1]-a[1])};
}

export function platformState(db,zrobeeAvailable=zrobeeFallbackCountries,{project='Atmosferi',catalog=null}={}){
  const now=Date.now(),since=now-86400000;
  const settings=projectSettings(db,zrobeeAvailable);
  const collector=collectorStatus(db,now);
  let recheck={};
  try{recheck=recheckStats(db);}catch{/* table appears after the first dashboard start */}
  const option=code=>({code,name:countryName(code)});
  const zrobeeActive=db.prepare(`select count(*) n from scraper_profiles p where p.enabled=1 and json_extract(p.config,'$.native') is null and json_extract(p.config,'$.project') is null
    and exists(select 1 from scraper_tasks t where t.profile=p.id and t.done=0)`).get().n;
  const projects={
    Atmosferi:{...settings.atmosferi,phase:settings.atmosferi.on?collector.phase:'paused',available:Object.keys(markets).map(option),recheck:recheck.atmosferi||null},
    Zrobee:{...settings.zrobee,phase:!settings.zrobee.on?'paused':zrobeeActive?'working':'idle',available:zrobeeAvailable.map(option),recheck:recheck.zrobee||null},
  };
  const view=project==='Zrobee'?zrobeeView(db,settings.zrobee,now,since,catalog):project==='Atmosferi'?atmosferiView(db,settings.atmosferi,now,since):null;
  return {at:now,project,projects,view};
}

export function zrobeeLeads(db,{profile,service,query},catalog){
  const names=new Map((catalog?.categories||[]).map(c=>[c.id,c]));
  const filters=['r.profile=?'],params=[profile];
  if(service){filters.push('r.service=?');params.push(service);}
  if(query){filters.push('(r.company like ? or r.email like ? or r.website like ? or r.city like ?)');params.push(...Array(4).fill('%'+query.replace(/[%_]/g,'')+'%'));}
  const country=JSON.parse(db.prepare('select config from scraper_profiles where id=?').get(profile)?.config||'{}').country;
  const shared=new Set(markSharedPhones(db.prepare(`select host,phone from ${qualifiedSearch} where profile=?`).all(profile),country).filter(r=>r.sharedPhone).map(r=>r.host+'|'+r.phone));
  return db.prepare(`select r.*,t.term from ${qualifiedSearch} r left join scraper_tasks t on t.profile=r.profile and t.service=r.service
    where ${filters.join(' and ')} order by r.rowid desc limit 500`).all(...params).map(r=>({
    company:r.company,email:r.email,phone:r.phone,website:r.website,city:r.city,term:r.term,
    specialty:names.get(r.service)?.name||'',kindName:names.get(r.service)?.category||'',status:'exported',sharedPhone:shared.has(r.host+'|'+r.phone),emailSource:r.evidence}));
}
