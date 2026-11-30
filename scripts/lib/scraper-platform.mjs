import {control,collectorStatus,currentMunicipality,readProjectSetting,scopeConfig} from './de-agency-plan.mjs';
import {leadKinds} from './business-lead-taxonomy.mjs';
import {markets} from './business-lead-markets.mjs';
import {recheckStats} from './web-recheck.mjs';

export const zrobeeFallbackCountries=['CZ','SK','AT','HU','US'];
const countryName=code=>markets[code]?.[1] || code;

// Project switches shared by the dashboard, the Zrobee page runner and the watchdog.
export function projectSettings(db,zrobeeAvailable=zrobeeFallbackCountries){
  const {paused}=control(db);
  const stored=readProjectSetting(db,'zrobee_countries');
  return {
    atmosferi:{on:!paused,countries:scopeConfig(db).active},
    zrobee:{on:!readProjectSetting(db,'zrobee_paused',false),
      countries:Array.isArray(stored)?stored.filter(c=>zrobeeAvailable.includes(c)):[...zrobeeAvailable]},
  };
}

export function platformState(db,zrobeeAvailable=zrobeeFallbackCountries){
  const now=Date.now(),since=now-86400000;
  const {kinds,paused}=control(db);
  const settings=projectSettings(db,zrobeeAvailable);
  const collector=collectorStatus(db,now);
  const running=kinds.length?currentMunicipality(db,kinds,now):null;
  const current=running?{...running,country:db.prepare('select country from municipalities where ags=?').get(running.ags)?.country}:null;
  const working=!paused && ['working','finishing'].includes(collector.phase);
  const plans=db.prepare(`with cities as (
    select m.country,j.kind,j.ags,m.name,count(*) tasks,
      sum(j.status='done' and j.due>?) done,sum(j.status='running') running,sum(j.status='retry') retry
    from scoped_jobs j join municipalities m using(ags) where m.active=1 and m.enabled=1
    group by m.country,j.kind,j.ags)
    select country,kind,count(*) total,sum(done=tasks) done,sum(retry) retry,
      max(case when running>0 then name end) city from cities group by country,kind`).all(now);
  const traffic=db.prepare(`select m.country,h.kind,coalesce(h.engine,'Neurčený zdroj') source,
    sum(h.fetched) checks,sum(h.contacts) contacts from run_history h join municipalities m using(ags)
    where finished>=? group by m.country,h.kind,h.engine`).all(since);
  const atmosState=p=>{
    if(paused)return 'Pozastaveno';
    if(p.total && p.done===p.total)return 'Dokončeno';
    if(collector.phase==='error')return 'Chyba sběrače';
    if(collector.phase==='offline')return 'Sběrač neběží';
    if(working && (p.city || current?.country===p.country))return 'Sbírá';
    return 'Ve frontě';
  };
  const rows=plans.filter(p=>kinds.includes(p.kind)).map(p=>({...p,project:'Atmosferi',name:leadKinds[p.kind]||p.kind,
    city:p.city || (current?.country===p.country?current.name:null),unit:'obcí',state:atmosState(p),
    traffic:traffic.filter(t=>t.country===p.country && t.kind===p.kind)}));
  const profileTraffic=db.prepare(`select r.profile,sum(case when c.reason!='foundEmail' then c.n else 0 end) checks,
    sum(case when c.reason in ('email','phoneOnly') then c.n else 0 end) contacts from scraper_runs r
    join scraper_web_counts c on c.run=r.id where r.at>=? group by r.profile`).all(since);
  const lastZrobee=db.prepare('select max(at) at from scraper_runs where at>=?').get(since)?.at ?? null;
  let zrobeeActive=0;
  for(const p of db.prepare(`select p.*,count(t.service) total,coalesce(sum(t.done),0) done from scraper_profiles p
      left join scraper_tasks t on t.profile=p.id group by p.id`).all()){
    const cfg=JSON.parse(p.config),stats=profileTraffic.find(t=>t.profile===p.id);
    const last=cfg.native?db.prepare('select status from scraper_runs where profile=? order by id desc limit 1').get(p.id):null;
    const allowed=!cfg.country || settings.zrobee.countries.includes(cfg.country);
    let state=cfg.native?({nativeRunning:'Sbírá',done:'Dokončeno',failed:'Chyba',interrupted:'Přerušeno'}[last?.status]||'Připraveno'):
      p.message?'Čeká na opakování':p.enabled?'Sbírá':p.total && p.done===p.total?'Dokončeno':'Pozastaveno';
    if(!cfg.native && p.enabled){
      if(!settings.zrobee.on)state='Projekt vypnutý';
      else if(!allowed)state='Země vypnutá';
      else zrobeeActive++;
    }
    rows.push({project:'Zrobee',id:p.id,name:p.name,country:cfg.country||'',city:cfg.city,unit:'dotazů',total:p.total,
      done:p.done,state,enabled:Boolean(p.enabled),native:Boolean(cfg.native),
      traffic:stats?[{source:cfg.engine,...stats}]:[]});
  }
  const maps=db.prepare(`select (select count(*) from bing_map_places) cards,
    count(case when error is not null then 1 end) errors from bing_map_queries`).get();
  const imported=db.prepare('select coalesce(sum(inserted),0) n from import_receipts where confirmed>=?').get(since).n;
  const exported=db.prepare('select count(*) n from scraper_results').get().n;
  const option=code=>({code,name:countryName(code)});
  let recheck={};
  try{recheck=recheckStats(db);}catch{/* table appears after the first dashboard start */}
  return {rows,maps,imported,exported,collector,at:now,projects:{
    Atmosferi:{...settings.atmosferi,phase:collector.phase,heartbeat:collector.heartbeat,last:collector.last,
      current:current&&{name:current.name,country:current.country,done:current.done,total:current.total},
      available:Object.keys(markets).map(option),recheck:recheck.atmosferi||null},
    Zrobee:{...settings.zrobee,phase:!settings.zrobee.on?'paused':zrobeeActive?'working':'idle',active:zrobeeActive,
      heartbeat:lastZrobee,available:zrobeeAvailable.map(option),recheck:recheck.zrobee||null},
  }};
}
