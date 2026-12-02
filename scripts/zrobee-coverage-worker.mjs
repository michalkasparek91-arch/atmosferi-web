import {qualifiedSearch} from './lib/lead-quality.mjs';
import {DatabaseSync} from 'node:sqlite';
import {parentPort,workerData} from 'node:worker_threads';
import {join} from 'node:path';
import {workDir} from './lib/de-agency-plan.mjs';
import {catalogFile,catalogCoverage} from './lib/zrobee-catalog.mjs';
import {adminConfigured} from './lib/zrobee-admin.mjs';
import {zrobeeCatalog,zrobeeRepo} from './lib/zrobee-scrapers.mjs';
import {importCountries,importState} from './lib/zrobee-import.mjs';

if(workerData?.indexes){
  const writer=new DatabaseSync(catalogFile);
  try{
    writer.exec(`pragma busy_timeout=15000;
      create index if not exists places_recent_checks on places(country,checked_at,web_status) where checked_at is not null;
      create index if not exists admin_leads_country_pass on admin_leads(country,pass);
      create index if not exists places_review_legacy on places(country,category) where web_services is null and web_status in ('email','phoneOnly','noContact') and website is not null;
      create index if not exists places_next_website on places(country,(email is null) desc,confidence desc)
        where web_status is null and website is not null;
      create index if not exists places_coverage on places(country,service,(coalesce(email,web_email) is not null),
        (admin_lead is null),(admin_lead is null and coalesce(email,web_email) is not null),
        (phone is not null or web_phone is not null),(website is not null),(web_email is not null and email is null),
        (web_status is not null and web_status<>'running'));
      create index if not exists places_map_points on places(country,service,lat,lon,admin_lead,city) where lat is not null;
      create index if not exists places_service_hits on places(country,web_services) where web_services is not null and admin_lead is null;
      create index if not exists places_web_emails on places(country) where web_email is not null;`);
  }finally{writer.close();}
  // No process.exit() here: exiting a worker while its module graph (with top-level await) is still
  // being evaluated aborts the whole panel (V8 "Check failed: (location_) != nullptr"). Without a
  // message listener the worker simply ends on its own.
}else{
const plan=new DatabaseSync(join(workDir,'plan.sqlite'),{readOnly:true});
const catalog=new DatabaseSync(catalogFile,{readOnly:true});
plan.exec('pragma busy_timeout=3500');
catalog.exec('pragma busy_timeout=5000');
const {categories}=zrobeeCatalog();
const counts=plan.prepare(`select r.service,count(*) n from ${qualifiedSearch} r join scraper_profiles p on p.id=r.profile
  where json_extract(p.config,'$.country')=? and json_extract(p.config,'$.project') is null group by r.service`);
parentPort.on('message',({id,country})=>{
  try {
    const searched=new Map(counts.all(country).map(r=>[r.service,r.n]));
    const data=catalogCoverage(catalog,country,categories,searched);
    const at=Date.now();
    const webCounts=catalog.prepare(`select count(*) records,count(case when web_status in ('email','phoneOnly') then 1 end) contacts
      from places where country=? and checked_at>=? and web_status<>'running'`).get(country,at-86400000);
    data.webDay={at,...webCounts};
    data.admin.connected=adminConfigured(zrobeeRepo);
    if(importCountries.includes(country)) data.import=importState(catalog,country,data.admin.connected);
    parentPort.postMessage({id,data});
  }catch(error){parentPort.postMessage({id,error:error.message});}
});
}
