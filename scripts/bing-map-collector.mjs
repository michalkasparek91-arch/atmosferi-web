import {control,openPlan} from './lib/de-agency-plan.mjs';
import {markets,cityAliasesByCountry} from './lib/business-lead-markets.mjs';
import {scanMap,closeMapBrowser} from './map-browser/scan.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const day=86400000;

async function writeMapState(write) {
  for (let attempt=0;;attempt++) {
    try { return write(); }
    catch (error) {
      if (![5,6].includes(error.errcode) || attempt>=5) throw error;
      await delay(250*(attempt+1));
    }
  }
}

export function initMaps(db) {
  db.exec(`create table if not exists bing_map_queries(ags text,kind text,term text,due integer,checked integer,found integer,error text,primary key(ags,kind,term));
    create table if not exists bing_map_places(id text primary key,card text);
    create table if not exists bing_map_matches(ags text,kind text,term text,id text,primary key(ags,kind,term,id));
    create index if not exists bing_map_matches_place on bing_map_matches(id,ags);
    create table if not exists bing_map_scans(ags text,kind text,term text,area text,status text not null default 'pending',
      due integer not null default 0, checked integer,first_page integer,found integer,passes integer,error text,
      primary key(ags,kind,term,area));
    create index if not exists bing_map_scans_due on bing_map_scans(due,area);`);
  if (!db.prepare("select 1 from settings where key='bing_card_details_v1'").get()) {
    db.exec('begin immediate');
    try {
      if (db.prepare("insert or ignore into settings values('bing_card_details_v1','true')").run().changes)
        db.exec("update bing_map_scans set due=0 where status='stable'");
      db.exec('commit');
    } catch (error) { db.exec('rollback');throw error; }
  }
}

export function postalArea(address, country, name) {
  if (typeof address!=='string') return '';
  const cityNames=[name,...(cityAliasesByCountry[country]?.[name] || [])];
  const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const city='(?:'+cityNames.map(escape).join('|')+')';
  const code={DE:'\\d{5}',FR:'\\d{5}',CZ:'\\d{3}\\s?\\d{2}',SK:'\\d{3}\\s?\\d{2}',PL:'\\d{2}-\\d{3}',AT:'\\d{4}',CH:'\\d{4}',HU:'\\d{4}'}[country];
  const pattern=code?'(?:^|[\\s·,])('+code+')\\s+'+city+'(?![\\p{L}])':
    country==='US'?city+'[,\\s]+[A-Z]{2}\\s+(\\d{5})(?:-\\d{4})?\\b':
    country==='GB'?city+'[,\\s]+([A-Z]{1,2}\\d[A-Z\\d]?)\\s+\\d[A-Z]{2}\\b':null;
  return pattern ? address.match(new RegExp(pattern,'iu'))?.[1].toUpperCase() || '' : '';
}

function nextJob(db,kinds) {
  const slots=kinds.map(()=>'?').join(',');
  const now=Date.now();
  const source=`from scoped_jobs j join municipalities m using(ags)`;
  const scope=`m.active=1 and m.enabled=1 and j.kind in (${slots}) and j.term<>'Overture Places'`;
  const columns='j.ags,j.kind,j.term,m.name,m.country,m.district';
  // Finish already discovered postal areas before starting another city.
  return db.prepare(`select ${columns},s.area,s.passes,s.status ${source}
    join bing_map_scans s using(ags,kind,term) where ${scope} and s.area<>'' and s.due<=?
    order by s.due,m.priority desc,m.population desc,s.area limit 1`).get(...kinds,now) ||
    db.prepare(`select ${columns},'' area,s.passes,s.status ${source}
      left join bing_map_scans s on s.ags=j.ags and s.kind=j.kind and s.term=j.term and s.area=''
      where ${scope} and coalesce(s.due,0)<=?
      order by m.priority desc,m.population desc,j.sequence,j.ags limit 1`).get(...kinds,now);
}

export async function collectMapPage(db,scan=scanMap) {
  const state=control(db);
  if (state.paused || !state.kinds.length) {await closeMapBrowser();return;}
  const job=nextJob(db,state.kinds);
  if (!job) {await closeMapBrowser();return;}
  const key=[job.ags,job.kind,job.term];
  const url=new URL('https://www.bing.com/maps');
  const language=markets[job.country]?.[0] || 'en';
  const countryName=new Intl.DisplayNames([language],{type:'region'}).of(job.country);
  const ambiguous=db.prepare('select 1 from municipalities where country=? and name=? and ags<>? and active=1 limit 1').get(job.country,job.name,job.ags);
  url.search=new URLSearchParams({q:[job.term,job.area,job.name,ambiguous&&job.district,countryName].filter(Boolean).join(' '),setlang:language,cc:job.country});
  const schedule=db.prepare(`insert into bing_map_scans(ags,kind,term,area,status,due,checked,first_page,found,passes,error)
    values(?,?,?,?,?,?,?,?,?,?,?) on conflict(ags,kind,term,area) do update set status=excluded.status,due=excluded.due,
    checked=excluded.checked,first_page=excluded.first_page,found=excluded.found,passes=excluded.passes,error=excluded.error`);
  const put=db.prepare(`insert into bing_map_places values(?,?) on conflict(id) do update set card=json_patch(card,excluded.card)`);
  const link=db.prepare('insert or ignore into bing_map_matches values(?,?,?,?)');
  const areas=new Set();
  const addArea=db.prepare("insert or ignore into bing_map_scans(ags,kind,term,area) values(?,?,?,?)");
  let saved=0;
  const save=async cards=>{
    await writeMapState(()=>{
      db.exec('begin immediate');
      try {
        for (const card of cards) {
          put.run(card.id,JSON.stringify(Object.fromEntries(Object.entries(card).filter(([,v])=>v!=null && v!==''))));
          link.run(...key,card.id);
          const area=postalArea(card.address,job.country,job.name);
          if (area) areas.add(area);
        }
        db.exec('commit');
      } catch(error) {db.exec('rollback');throw error;}
    });
    saved+=cards.length;
  };
  const allowed=db.prepare('select 1 from scoped_jobs j join municipalities m using(ags) where j.ags=? and j.kind=? and j.term=? and m.active=1 and m.enabled=1');
  const enabled=()=>{const s=control(db);return !s.paused && s.kinds.includes(job.kind) && Boolean(allowed.get(...key));};
  let result,reason=null;
  try {
    result=await scan(url,{save,enabled,limit:job.status==='limited'?Math.min(1200,Math.max(100,job.passes*2)):100});
  } catch(error) {
    reason=error.message.split('\n')[0].slice(0,180);
    result={status:'error',count:saved,first:null,passes:0};
  }
  const now=Date.now();
  const due=now+({stable:30*day,paused:0,limited:60000,error:3600000}[result.status]);
  await writeMapState(()=>{
    db.exec('begin immediate');
    try {
      schedule.run(...key,job.area,result.status,due,now,result.first,result.count,result.passes,reason);
      if (!job.area) db.prepare(`insert or replace into bing_map_queries(ags,kind,term,due,checked,found,error) values(?,?,?,?,?,?,?)`)
        .run(...key,due,now,result.count,reason);
      if (job.area || result.count>=18 || result.status==='limited') {
        if (!job.area) {
          // Existing catalogues can cover districts absent from the first Bing view.
          const known=db.prepare(`select distinct json_extract(address,'$.postcode') postcode,
            json_extract(address,'$.locality') locality from overture_sites where ags=? and eligible=1 and address is not null`).all(job.ags);
          for (const {postcode,locality} of known) {
            const area=postalArea(postcode+' '+locality,job.country,job.name);
            if (area) areas.add(area);
          }
        }
        for (const area of areas) addArea.run(...key,area);
      }
      db.exec('commit');
    } catch(error) {db.exec('rollback');throw error;}
  });
  return {...result,area:job.area,city:job.name};
}

if (import.meta.main) {
  const db=openPlan();
  try {initMaps(db);console.log(await collectMapPage(db));}
  finally {await closeMapBrowser();db.close();}
}

