// All continuous collection work of the panel runs here, in one thread with its own database connections:
// Zrobee search pages, wizard projects (websites and search), Bing Maps (Atmosferi municipalities and gap
// search abroad), the re-check of websites without a contact and the Zrobee catalogue website checks.
// These jobs wait for the Atmosferi collector's locks and do synchronous SQLite work; here that waiting
// never freezes the panel. The main thread only sends "kick" messages and gets busy flags and log lines back.
import { parentPort } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { openPlan } from './de-agency-plan.mjs';
import { initLibrary, zrobeeCatalog, runLibraryPage, runMapPage, saveProfileLead } from './zrobee-scrapers.mjs';
import { projectSettings, zrobeeFallbackCountries } from './scraper-platform.mjs';
import { openZrobeeCatalog, enrichCatalogBatch, catalogCountries } from './zrobee-catalog.mjs';
import { listProjects, openProjectDb, projectCategories, ensureSearchProfiles } from './custom-projects.mjs';
import { initMaps, collectMapPage } from '../bing-map-collector.mjs';
import { feedBingMaps } from './catalog-sources.mjs';
import { initRecheck, enqueueMisses, recheckBatch } from './web-recheck.mjs';
import { queueBackgroundRows } from './de-agency-background.mjs';
import { adminRow } from '../find-business-leads.mjs';
import { markets } from './business-lead-markets.mjs';
import { workDir } from './de-agency-plan.mjs';
import { initLeadIndex, refreshLeadIndex } from './lead-index.mjs';

const log = (...args) => parentPort.postMessage({ log: args.map(String).join(' ') });
const error = (...args) => parentPort.postMessage({ error: args.map(String).join(' ') });
const state = (patch) => parentPort.postMessage({ state: patch });

async function openWithRetry(open) {
  for (let attempt = 0; ; attempt++) {
    try { return open(); }
    catch (e) { if (!/locked|busy/i.test(e.message) || attempt >= 20) throw e; await delay(1500); }
  }
}
// Waiting for the collector's lock is fine here: nobody looks at this thread.
const db = await openWithRetry(() => { const d = openPlan(); d.exec('pragma busy_timeout=8000'); initLibrary(d); initMaps(d); initRecheck(d); initLeadIndex(d); return d; });
const zrobeeDb = await openWithRetry(() => openZrobeeCatalog(undefined, { busy: 30000, reader: true }));
const projectDbs = new Map();
const projectDb = p => { if (!projectDbs.has(p.slug)) projectDbs.set(p.slug, openProjectDb(p)); return projectDbs.get(p.slug); };
let catalog, catalogAt = 0;
const loadLibrary = () => { if (!catalog || Date.now() - catalogAt > 10 * 60000) { catalog = zrobeeCatalog(); catalogAt = Date.now(); } return catalog; };
const zrobeeCountries = () => { try { return loadLibrary().countries; } catch { return zrobeeFallbackCountries; } };
const projectSearchCatalog = p => ({ categories: p.obory.map(o => ({ id: o.id, name: o.name, labels: {}, phrases: o.words, terms: o.terms })) });

const busy = {};
function job(name, fn) {
  return async () => {
    if (busy[name]) return;
    busy[name] = true;
    try { await fn(); parentPort.postMessage({ beat: name }); }
    catch (e) { error(name + ':', e.message); }
    finally { busy[name] = false; }
  };
}

const ticks = {
  library: job('library', async () => {
    if (!db.prepare('select 1 from scraper_profiles where enabled=1 and next_at<=? limit 1').get(Date.now())) return;
    const { zrobee } = projectSettings(db, zrobeeCountries());
    if (!zrobee.on || !zrobee.countries.length) return;
    state({ nextPageBusy: true });
    try { await runLibraryPage(db, loadLibrary(), { countries: zrobee.countries }); }
    finally { state({ nextPageBusy: false }); }
  }),
  projectWeb: job('projectWeb', async () => {
    try {
      for (;;) {
        let worked = 0;
        for (const p of listProjects(db).filter(x => x.on)) {
          state({ projectWebBusy: p.slug });
          worked += await enrichCatalogBatch(projectDb(p), { countries: p.countries, categories: projectCategories(p), limit: 4 });
        }
        if (!worked) break;
      }
    } finally { state({ projectWebBusy: null }); }
  }),
  projectSearch: job('projectSearch', async () => {
    for (const p of listProjects(db).filter(x => x.on && x.search?.on)) {
      ensureSearchProfiles(db, p, projectDb(p));
      await runLibraryPage(db, projectSearchCatalog(p), { countries: p.countries, project: p.slug });
    }
  }),
  // One shared map browser: Atmosferi's municipality scans and the gap searches abroad take turns.
  map: (() => {
    let turn = 0;
    const gapPage = async () => {
      const { zrobee } = projectSettings(db, zrobeeCountries());
      if (zrobee.on && zrobee.countries.length) {
        const done = await runMapPage(db, loadLibrary(), { countries: zrobee.countries });
        if (done) return done;
      }
      for (const p of listProjects(db).filter(x => x.on && x.search?.on)) {
        const done = await runMapPage(db, projectSearchCatalog(p), { countries: p.countries, project: p.slug });
        if (done) return done;
      }
    };
    return job('map', async () => {
      const gapsFirst = turn++ % 2 === 1;
      if (gapsFirst && await gapPage().catch(e => error('Bing Maps · mezery:', e.message))) return;
      const scan = await collectMapPage(db);
      if (scan?.count) feedBingMaps(db);
      if (!gapsFirst && !scan) await gapPage().catch(e => error('Bing Maps · mezery:', e.message));
    });
  })(),
  recheck: job('recheck', async () => {
    const queued = enqueueMisses(db);
    if (queued) log('Nové prověření webů bez kontaktu: ve frontě ' + queued + ' webů.');
    // Re-read the project switches before every batch so turning a project off stops it within one batch.
    const allowedNow = () => {
      const settings = projectSettings(db, zrobeeCountries());
      return (project, input) => project === 'atmosferi' ? settings.atmosferi.on && settings.atmosferi.countries.includes(input.country) :
        settings.zrobee.on && (!input.country || settings.zrobee.countries.includes(input.country));
    };
    const deliver = async (project, found) => {
      if (project === 'atmosferi') {
        const rows = found.map(({ lead }) => { lead.countryName ??= markets[lead.country]?.[1] || lead.country; return adminRow(lead, 'recheck'); });
        await queueBackgroundRows(rows);
        log('Nové prověření: ' + rows.length + ' nových e-mailů do importu adminu.');
        return;
      }
      for (const { lead, site } of found) {
        if (site.profile && db.prepare('select 1 from scraper_tasks where profile=? and service=? limit 1').get(site.profile, site.service))
          saveProfileLead(db, site.profile, site.service, lead);
      }
    };
    while (await recheckBatch(db, { allowed: allowedNow(), deliver, limit: 6 })) { /* keep draining while there is work */ }
  }),
  catalog: job('catalog', async () => {
    let lib; try { lib = loadLibrary(); } catch { return; }
    for (;;) {
      const { zrobee } = projectSettings(db, zrobeeCountries());
      const countries = zrobee.on ? zrobee.countries.filter(c => catalogCountries.includes(c)) : [];
      if (!await enrichCatalogBatch(zrobeeDb, { countries, categories: lib.categories, limit: 6 })) break;
    }
  }),
};

// Own schedule (the same rhythm the panel had), plus kicks from the panel after a user action.
const every = { library: 30000, projectWeb: 60000, projectSearch: 30000, map: 30000, recheck: 5 * 60000, catalog: 3 * 60000 };
const first = { library: 5000, projectWeb: 20000, projectSearch: 25000, map: 10000, recheck: 30000, catalog: 45000 };
for (const [name, ms] of Object.entries(every)) {
  setTimeout(() => void ticks[name](), first[name]);
  setInterval(() => void ticks[name](), ms);
}
parentPort.on('message', ({ kick, after = 0, close, call, id, options }) => {
  if (close) { for (const d of projectDbs.values()) d.close(); projectDbs.clear(); return; }
  // The contact index (new batch files → lead_index) is written here too; the panel may wait for it.
  if (call === 'indexLeads') {
    refreshLeadIndex(db, workDir, options).then(result => parentPort.postMessage({ id, result }), e => parentPort.postMessage({ id, error: e.message }));
    return;
  }
  if (ticks[kick]) setTimeout(() => void ticks[kick](), after);
});
parentPort.postMessage({ ready: true });
