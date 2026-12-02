import {qualifiedSearch} from './lib/lead-quality.mjs';
import {DatabaseSync} from 'node:sqlite';
import {parentPort,workerData} from 'node:worker_threads';
import {join} from 'node:path';
import {zrobeeCatalog} from './lib/zrobee-scrapers.mjs';
import {adminCountries,catalogFile} from './lib/zrobee-catalog.mjs';
import {workDir} from './lib/de-agency-plan.mjs';
import {geoAggregate,geoService} from './lib/zrobee-geo.mjs';

const country=workerData.country;
if(!adminCountries.includes(country))throw Error('Neplatná země.');
const {categories}=zrobeeCatalog();
const plan=new DatabaseSync(join(workDir,'plan.sqlite'),{readOnly:true});
const catalog=new DatabaseSync(catalogFile,{readOnly:true});
plan.exec('pragma busy_timeout=3500');
catalog.exec('pragma busy_timeout=5000');
try {
  const found=plan.prepare(`select r.service,r.city,count(*) n from ${qualifiedSearch} r join scraper_profiles p on p.id=r.profile
    where json_extract(p.config,'$.country')=? and json_extract(p.config,'$.project') is null and r.city is not null
    group by r.service,r.city`).all(country);
  catalog.exec('begin');
  const aggregate=geoAggregate(catalog,country,categories,found);
  catalog.exec('commit');
  const data=aggregate.out;
  for(const id of aggregate.services.keys())data.services[id]=geoService(aggregate,id);
  data.categories=categories.map(({id,name,category})=>({id,name,category}));
  data.at=Date.now();
  parentPort.postMessage(data);
}finally{catalog.close();plan.close();}

