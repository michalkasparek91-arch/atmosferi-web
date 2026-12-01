import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { zrobeeCatalog, zrobeeLabel, initLibrary, createGapProfiles, runMapPage, runLibraryPage, mapBudget } from './lib/zrobee-scrapers.mjs';

const catalog = zrobeeCatalog();
const plumber = catalog.categories.find(c => c.labels['en-US'] === 'Plumber');

test('subcategories have local search terms abroad and never a Czech word', () => {
  assert.equal(zrobeeLabel(plumber, 'RS'), 'vodoinstalater');
  assert.equal(zrobeeLabel(plumber, 'SE'), 'rörmokare');
  assert.equal(zrobeeLabel(plumber, 'NO'), 'rørlegger');
  assert.equal(zrobeeLabel(plumber, 'ME'), 'vodoinstalater');
  assert.equal(zrobeeLabel(plumber, 'PL'), 'Plumber');
  assert.equal(zrobeeLabel(plumber, 'CZ'), plumber.name);
  for (const c of catalog.categories) for (const cc of ['RS', 'SE', 'NO']) assert.ok(zrobeeLabel(c, cc) && zrobeeLabel(c, cc) !== c.name, c.name + ' ' + cc);
});

test('gap search abroad runs on Bing Maps: cards are crawled, card phones kept, the web runner leaves it alone', async () => {
  const db = new DatabaseSync(':memory:');
  initLibrary(db);
  assert.deepEqual(createGapProfiles(db, catalog, { country: 'SE', services: [plumber.id], cities: ['Göteborg'], engine: 'bingmaps' }), { profiles: 1, tasks: 1 });
  assert.equal(db.prepare('select term from scraper_tasks').get().term, 'rörmokare');
  const searched = [];
  await runLibraryPage(db, catalog, { searchPage: async q => { searched.push(q); return { results: [] }; } });
  assert.equal(searched.length, 0, 'map tasks are not web searches');
  let url;
  const scan = async (u, { save }) => { url = u; await save([
    { id: 'ypid:1', name: 'Rör AB', website: 'https://ror.se', phone: '+46 31 123 45 67' },
    { id: 'ypid:2', name: 'VVS Nord', phone: '031-555 66 77' },
    { id: 'ypid:3', name: 'Tyst AB', website: 'https://tyst.se' },
  ]); return { status: 'stable', count: 3 }; };
  const crawl = async c => c.url.hostname === 'ror.se' ? { company: 'Rör AB', email: { value: 'info@ror.se', source: 'https://ror.se/kontakt' }, website: 'https://ror.se' } : null;
  const open = { quiet: false, spent: {}, full: [] };
  const done = await runMapPage(db, catalog, { scan, crawl, budget: open });
  assert.equal(done.cards, 3);
  assert.equal(url.searchParams.get('q'), 'rörmokare Göteborg Sverige');
  assert.equal(url.searchParams.get('cc'), 'SE');
  const rows = db.prepare('select host,company,email,phone from scraper_results order by host').all().map(r => ({ ...r }));
  assert.deepEqual(rows, [
    { host: 'ror.se', company: 'Rör AB', email: 'info@ror.se', phone: '+46 31 123 45 67' },
    { host: 'tel:031555667' + '7', company: 'VVS Nord', email: null, phone: '031-555 66 77' },
  ]);
  assert.equal(db.prepare('select done from scraper_tasks').get().done, 1);
  assert.equal(await runMapPage(db, catalog, { scan, crawl, budget: open }), undefined, 'nothing left');
});

test('Bing Maps budget: a quiet night and a daily cap per country', () => {
  const db = new DatabaseSync(':memory:');
  initLibrary(db);
  const night = new Date(); night.setHours(3, 0, 0, 0);
  assert.equal(mapBudget(db, { now: night }).quiet, true);
  createGapProfiles(db, catalog, { country: 'SE', services: [plumber.id], cities: ['Malmö'], engine: 'bingmaps' });
  const id = db.prepare('select id from scraper_profiles').get().id;
  for (let i = 0; i < 3; i++) db.prepare('insert into scraper_runs(profile,at,status,detail) values(?,?,?,?)').run(id, Date.now(), 'page', 'x');
  const day = new Date(); day.setHours(12, 0, 0, 0);
  assert.deepEqual(mapBudget(db, { dailyCap: 3, now: day }).full, ['SE']);
  assert.deepEqual(mapBudget(db, { dailyCap: 4, now: day }).full, []);
});
