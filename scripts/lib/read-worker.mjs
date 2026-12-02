import {addProjectTabs} from './dashboard-project-tabs.mjs';
// The panel's heavy read-only views of plan.sqlite run here, on their own read-only connection:
// the Atmosferi plan (municipalities × search terms), its history and the project overview. The main
// thread keeps answering and writing meanwhile; the collector writing plan.sqlite never blocks a read.
import { parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { workDir, snapshot, states, history, scopedJobsView } from './de-agency-plan.mjs';
import { platformState, zrobeeFallbackCountries } from './scraper-platform.mjs';
import { zrobeeCatalog } from './zrobee-scrapers.mjs';

let db, catalog, catalogAt = 0;
const open = () => db ??= (() => { const d = new DatabaseSync(join(workDir, 'plan.sqlite'), { readOnly: true }); d.exec('pragma busy_timeout=3000'); return scopedJobsView(d); })();
const library = () => {
  if (Date.now() - catalogAt > 10 * 60000) { try { catalog = zrobeeCatalog(); } catch { catalog = null; } catalogAt = Date.now(); }
  return catalog;
};

const ops = {
  atmosferiSnapshot:({projectWebBusy})=>{
    const d=open();
    d.exec('begin');
    try {
      return JSON.stringify(addProjectTabs(d,platformState(d,undefined,{project:'Atmosferi'}),projectWebBusy));
    }finally{d.exec('rollback');}
  },
  plan: options => ({ ...snapshot(open(), options), states }),
  history: ({ before }) => history(open(), before),
  platform: ({ project, custom }) => platformState(open(), library()?.countries || zrobeeFallbackCountries,
    custom ? { project: custom } : { project, catalog: project === 'Zrobee' ? library() : null }),
};

parentPort.on('message', ({ id, op, args }) => {
  try { parentPort.postMessage({ id, result: ops[op](args) }); }
  catch (error) { parentPort.postMessage({ id, error: error.message }); }
});
