import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPlan } from './lib/de-agency-plan.mjs';
import { initLibrary, createGapProfiles, zrobeeLabel } from './lib/zrobee-scrapers.mjs';
import { openZrobeeCatalog, enrichCatalogBatch, catalogCoverage, catalogCsv, gapServices, serviceMatcher } from './lib/zrobee-catalog.mjs';

const categories = [
  { id: 'plumber', name: 'Instalatér', category: 'Instalatér a topenář', labels: { 'de-AT': 'Installateur (Gas, Wasser, Heizung)' }, phrases: ['installateur', 'sanitärinstallation'] },
  { id: 'boiler', name: 'Výměna kotle', category: 'Instalatér a topenář', labels: { 'de-AT': 'Gasthermentausch & Neuinstallation' }, phrases: ['thermentausch'] },
  { id: 'chimney', name: 'Kominík', category: 'Instalatér a topenář', labels: { 'de-AT': 'Rauchfangkehrer (Kehrung & Befund)' }, phrases: ['rauchfangkehrer'] },
];
function catalog(t) {
  const db = openZrobeeCatalog(':memory:'); t.after(() => db.close());
  const put = db.prepare('insert into places(place_id,country,service,name,email,phone,website,city,confidence) values (?,?,?,?,?,?,?,?,?)');
  put.run('a', 'AT', 'plumber', 'Installateur A', null, '+4311', 'https://a.at', 'Wien', 0.9);
  put.run('b', 'AT', 'plumber', 'Installateur B', 'b@b.at', '+4312', 'https://b.at', 'Graz', 0.95);
  put.run('c', 'DE', 'plumber', 'Sanitär C', null, null, 'https://c.de', 'Köln', 0.9);
  return db;
}

test('website checks add e-mails and the services a business names, without touching the database while loading', async t => {
  const db = catalog(t);
  const seen = [];
  const crawl = async site => { seen.push(site.url.hostname); site.siteText = 'Wir bieten Thermentausch und Sanitärinstallation'; site.webOutcome = 'email';
    return { email: { value: 'office@' + site.url.hostname, source: site.url.href }, phone: null }; };
  assert.equal(await enrichCatalogBatch(db, { countries: ['AT'], categories, crawl }), 2);
  assert.deepEqual(seen, ['a.at', 'b.at'], 'businesses without an e-mail come first, other countries wait');
  const a = db.prepare("select * from places where place_id='a'").get();
  assert.equal(a.web_email, 'office@a.at');
  assert.deepEqual(JSON.parse(a.web_services), ['boiler']);
  assert.equal(await enrichCatalogBatch(db, { countries: ['AT'], categories, crawl }), 0);
  const cov = catalogCoverage(db, 'AT', categories, new Map());
  assert.equal(cov.covered, 2);
  assert.deepEqual(gapServices(cov), ['chimney']);
  assert.equal(cov.totals.emails, 2);
  const csv = [...catalogCsv(db, 'AT', categories)].join('').trim().split('\r\n');
  assert.equal(csv.length, 3);
  assert.match(csv[1], /"Instalatér";"Výměna kotle";"Installateur A";"office@a.at"/);
});

test('gap search creates one profile per city with German terms for Germany', t => {
  const db = openPlan(':memory:'); t.after(() => db.close());
  initLibrary(db);
  const result = createGapProfiles(db, { categories }, { country: 'DE', services: ['chimney'], cities: ['Köln', 'Bonn'] });
  assert.deepEqual(result, { profiles: 2, tasks: 2 });
  assert.deepEqual(db.prepare('select distinct term from scraper_tasks').all().map(r => r.term), ['Schornsteinfeger']);
  assert.equal(zrobeeLabel(categories[0], 'DE'), 'Sanitär- und Heizungsinstallateur');
  assert.equal(zrobeeLabel(categories[0], 'AT'), 'Installateur (Gas, Wasser, Heizung)');
  assert.deepEqual(createGapProfiles(db, { categories }, { country: 'DE', services: ['chimney'], cities: ['Köln'] }), { profiles: 1, tasks: 0 });
});

test('service phrases shorter than five letters never match', () => {
  const match = serviceMatcher([{ id: 'x', phrases: ['bad', 'badezimmer'] }]);
  assert.deepEqual(match('Wir sind ein Bad-Team'), []);
  assert.deepEqual(match('Badezimmer planen'), ['x']);
});
