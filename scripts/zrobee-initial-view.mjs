import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {parentPort,workerData} from 'node:worker_threads';
import {join} from 'node:path';
import {platformState,zrobeeFallbackCountries} from './lib/scraper-platform.mjs';
import {zrobeeCatalog} from './lib/zrobee-scrapers.mjs';
import {adminCountries} from './lib/zrobee-catalog.mjs';
import {addProjectTabs} from './lib/dashboard-project-tabs.mjs';
import {scopedJobsView} from './lib/de-agency-plan.mjs';

// A first-time visitor can read the last committed runs while the collector is busy starting or writing.
const db=scopedJobsView(new DatabaseSync(join(workerData.workDir,'plan.sqlite'),{readOnly:true}));
try {
  let catalog;
  try {catalog=zrobeeCatalog();} catch {/* Project settings still work without the adjacent checkout. */}
  const state=platformState(db,catalog?.countries||zrobeeFallbackCountries,{project:'Zrobee',catalog});
  for(const country of state.view.countries)if(adminCountries.includes(country.code)){
    country.coverageStatus='loading';
    // The last coverage the panel computed (kept on disk), so the first view is not empty.
    try{const saved=JSON.parse(readFileSync(join(workerData.workDir,'coverage-v2-'+country.code+'.json'),'utf8'));if(saved?.totals)country.coverage=saved;}catch{/* not computed yet */}
  }
  state.preliminary=true;
  parentPort.postMessage(JSON.stringify(addProjectTabs(db,state,workerData.projectWebBusy)));
} finally {db.close();}

