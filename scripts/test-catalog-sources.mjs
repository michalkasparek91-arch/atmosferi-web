import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPlan, setActiveCountries } from './lib/de-agency-plan.mjs';
import { initMaps } from './bing-map-collector.mjs';
import { feedBingMaps, refreshOsm, osmQuery, catalogCounts } from './lib/catalog-sources.mjs';
import { overturePage } from './lib/overture-agencies.mjs';

function plan(t) {
  const db = openPlan(':memory:'); t.after(() => db.close());
  initMaps(db);
  db.prepare(`insert into municipalities(ags,name,search_name,district,land,population,country) values
    ('05315000','Köln','koln','Köln','Nordrhein-Westfalen',1000000,'DE'),('05314000','Bonn','bonn','Bonn','Nordrhein-Westfalen',300000,'DE')`).run();
  db.prepare("insert into jobs(ags,kind,term,status,due) values ('05315000','marketing','Overture Places','done',9e15)").run();
  db.prepare("insert into overture_sites(ags,searchTerm,url,title,placeId,datasets) values ('05315000','Werbeagentur','https://known.de/','Known','o1','meta, Overture')").run();
  return db;
}

test('Bing Maps cards become catalogue websites of their municipality, once', t => {
  const db = plan(t);
  const card = (id, website) => db.prepare('insert into bing_map_places values (?,?)').run(id, JSON.stringify({ id, name: 'Agentur ' + id, website }));
  card('ypid:1', 'https://neu-agentur.de'); card('ypid:2', 'known.de'); card('ypid:3', null);
  for (const id of ['ypid:1', 'ypid:2', 'ypid:3']) db.prepare("insert into bing_map_matches values ('05315000','marketing','Werbeagentur',?)").run(id);
  assert.equal(feedBingMaps(db).added, 1);
  assert.equal(feedBingMaps(db).added, 0);
  assert.equal(db.prepare("select status from jobs where ags='05315000' and term='Overture Places'").get().status, 'pending');
  const page = overturePage(db, '05315000', '1');
  assert.deepEqual(page.results.map(r => [r.url, r.datasets, r.placeId]), [['https://neu-agentur.de/', 'Bing Maps', 'bing:ypid:1']]);
});

test('OpenStreetMap agencies with a website are placed by town and refreshed weekly', async t => {
  const db = plan(t);
  let calls = 0;
  const fetcher = async (url, options) => {
    calls++;
    assert.match(String(options.body), /advertising_agency/);
    return { ok: true, json: async () => ({ elements: [
      { type: 'node', id: 1, lat: 50.9, lon: 6.9, tags: { name: 'Kreativ GmbH', office: 'advertising_agency', website: 'kreativ-koeln.de', 'addr:city': 'Köln' } },
      { type: 'way', id: 2, center: { lat: 50.7, lon: 7.1 }, tags: { name: 'PR Bonn', office: 'public_relations', 'contact:website': 'https://pr-bonn.de', 'addr:city': 'Bonn' } },
      { type: 'node', id: 3, tags: { name: 'Ohne Web', office: 'marketing', 'addr:city': 'Köln' } },
      { type: 'node', id: 4, tags: { name: 'Irgendwo', office: 'marketing', website: 'https://x.de', 'addr:city': 'Nirgendwo' } },
    ] }) };
  };
  const [result] = await refreshOsm(db, { countries: ['DE'], boundariesFor: () => null, fetcher });
  assert.equal(result.added, 2);
  assert.deepEqual(db.prepare("select ags,searchTerm,datasets from overture_sites where datasets='OpenStreetMap' order by ags").all().map(r => [r.ags, r.searchTerm]),
    [['05314000', 'Kommunikationsagentur'], ['05315000', 'Werbeagentur']]);
  await refreshOsm(db, { countries: ['DE'], boundariesFor: () => null, fetcher });
  assert.equal(calls, 1, 'second refresh within a week is skipped');
  assert.deepEqual(catalogCounts(db), { Overture: 1, OpenStreetMap: 2, 'Bing Maps': 0 });
  assert.match(osmQuery('AT'), /"ISO3166-1"="AT"/);
});

test('a failed Overpass request is retried later, not every few minutes', async t => {
  const db = plan(t);
  let calls = 0;
  const fetcher = async () => { calls++; return { ok: false, status: 504 }; };
  const [result] = await refreshOsm(db, { countries: ['DE'], boundariesFor: () => null, fetcher });
  assert.match(result.error, /504/);
  await refreshOsm(db, { countries: ['DE'], boundariesFor: () => null, fetcher });
  assert.equal(calls, 1);
});
