import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {control,openPlan,workDir} from './lib/de-agency-plan.mjs';
import {markets} from './lib/business-lead-markets.mjs';

const run=promisify(execFile);
export function mapCards(html){
  const cards=new Map();
  for(const match of html.matchAll(/<[^>]+\bdata-entity="([^"]+)"[^>]*>/gi)){
    try{
      const raw=match[1].replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&amp;','&');
      const {entity:e}=JSON.parse(raw);
      if(!e?.title || !e.id?.startsWith('ypid:'))continue;
      cards.set(e.id,{id:e.id,name:e.title,address:e.address??null,phone:e.phone??null,website:e.website??e.websiteUrl??null});
    }catch{continue;}
  }
  return [...cards.values()];
}

export function initMaps(db){
  db.exec(`create table if not exists bing_map_queries(ags text,kind text,term text,due integer,checked integer,found integer,error text,primary key(ags,kind,term));
    create table if not exists bing_map_places(id text primary key,card text);
    create table if not exists bing_map_matches(ags text,kind text,term text,id text,primary key(ags,kind,term,id));`);
}

export async function collectMapPage(db){
  const state=control(db);
  if(state.paused || !state.kinds.length)return;
  const slots=state.kinds.map(()=>'?').join(',');
  const job=db.prepare(`select m.name,m.country,j.ags,j.kind,j.term from scoped_jobs j join municipalities m using(ags)
    left join bing_map_queries b on b.ags=j.ags and b.kind=j.kind and b.term=j.term
    where m.active=1 and m.enabled=1 and j.kind in (${slots}) and j.term<>'Overture Places' and coalesce(b.due,0)<=?
    order by (b.checked is null) desc,m.priority desc,m.population desc,j.sequence,j.ags limit 1`).get(...state.kinds,Date.now());
  if(!job)return;
  const key=[job.ags,job.kind,job.term];
  const set=db.prepare('insert into bing_map_queries values(?,?,?,?,?,?,?) on conflict(ags,kind,term) do update set due=excluded.due,checked=excluded.checked,found=excluded.found,error=excluded.error');
  const url=new URL('https://www.bing.com/maps');
  const language=markets[job.country]?.[0] || 'en';
  const countryName=new Intl.DisplayNames([language],{type:'region'}).of(job.country);
  url.search=new URLSearchParams({q:[job.term,job.name,countryName].join(' '),setlang:language,cc:job.country});
  try{
    const chrome=[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean).map(p=>join(p,'Google/Chrome/Application/chrome.exe')).find(existsSync);
    if(!chrome)throw Error('Chrome nebyl nalezen.');
    const {stdout}=await run(chrome,['--headless=new','--disable-extensions','--disable-gpu','--no-first-run',
      '--user-data-dir='+join(workDir,'map-browser'),'--virtual-time-budget=10000','--dump-dom',url.href],
      {windowsHide:true,timeout:150000,maxBuffer:16*1024*1024});
    const cards=mapCards(stdout);
    if(!cards.length)throw Error('Mapa nevrátila rozpoznatelné firemní karty.');
    db.exec('begin immediate');
    try{
      const put=db.prepare('insert or replace into bing_map_places values(?,?)');
      const link=db.prepare('insert or ignore into bing_map_matches values(?,?,?,?)');
      for(const c of cards){put.run(c.id,JSON.stringify(c));link.run(...key,c.id);}
      set.run(...key,Date.now()+30*86400000,Date.now(),cards.length,null);
      db.exec('commit');
    }catch(e){db.exec('rollback');throw e;}
  }catch(e){
    const message=e.killed?'Chrome nedokončil načtení mapy v časovém limitu.':e.code?'Chrome: '+e.code:e.message.split('\n')[0];
    set.run(...key,Date.now()+3600000,Date.now(),0,message.slice(0,180));
  }
}

if(import.meta.main){
  const db=openPlan();
  try{initMaps(db);await collectMapPage(db);}finally{db.close();}
}
