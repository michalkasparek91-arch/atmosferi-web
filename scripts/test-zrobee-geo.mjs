import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openZrobeeCatalog } from './lib/zrobee-catalog.mjs';
import { countryGrid, geoAggregate, geoService, geoGapPlan } from './lib/zrobee-geo.mjs';

const categories = [{ id: 'plumber', category: 'Instalatér' }, { id: 'boiler', category: 'Instalatér' }, { id: 'hair', category: 'Krása' }];

test('territory: a category with firms only in Vienna covers Vienna, not Austria', t => {
  const db = openZrobeeCatalog(':memory:'); t.after(() => db.close());
  const g = countryGrid('AT');
  assert.ok(g.km >= 20 && g.km <= 40 && g.cols > g.rows);
  const put = db.prepare('insert into places(place_id,country,service,name,lat,lon,admin_lead) values (?,?,?,?,?,?,?)');
  // Vienna: 3 plumbers downloaded, 1 linked to the admin; Graz and Innsbruck: hairdressers (activity only for plumbers).
  put.run('v1', 'AT', 'plumber', 'A', 48.21, 16.37, null); put.run('v2', 'AT', 'plumber', 'B', 48.20, 16.38, null);
  put.run('v3', 'AT', 'plumber', 'C', 48.21, 16.36, 'l1');
  put.run('g1', 'AT', 'hair', 'G', 47.07, 15.44, null); put.run('i1', 'AT', 'hair', 'I', 47.26, 11.39, null);
  put.run('far', 'AT', 'hair', 'Praha', 50.08, 14.42, null); // outside Austria's box: ignored
  db.prepare('insert into admin_leads(lead_id,country,subs,lat,lon) values (?,?,?,?,?)').run('l1', 'AT', JSON.stringify(['plumber', 'boiler']), 48.21, 16.36);
  db.prepare('insert into admin_leads(lead_id,country,subs,lat,lon) values (?,?,?,?,?)').run('l2', 'AT', JSON.stringify(['hair']), 47.07, 15.44);
  const { out } = geoAggregate(db, 'AT', categories);
  assert.equal(out.activity.length, 3, 'Vienna, Graz, Innsbruck');
  // Vienna weighs 3 of 3+1+1 businesses.
  assert.equal(out.groups['Instalatér'].coverage, 60);
  assert.equal(out.groups['Instalatér'].admin, 60);
  assert.equal(out.groups['Krása'].coverage, 40);
  assert.equal(out.groups['Krása'].admin, 20, 'only Graz has a hairdresser in the admin');
  assert.equal(out.all.coverage, 100);
  const vienna = out.groups['Instalatér'].cells[0];
  assert.deepEqual(vienna.slice(1), [2, 1], 'two downloaded, one admin contact counted once although in two subcategories');
  assert.equal(out.services.boiler.coverage, 60);
  const { cells } = geoService(geoAggregate(db, 'AT', categories), 'hair');
  assert.equal(cells.length, 2);
});

test('gap plan: a subcategory is searched in the busiest towns that still lack it', t => {
  const db = openZrobeeCatalog(':memory:'); t.after(() => db.close());
  const put = db.prepare('insert into places(place_id,country,service,name,city,lat,lon) values (?,?,?,?,?,?,?)');
  let n = 0;
  const add = (service, city, lat, lon, count) => { for (let i = 0; i < count; i++) put.run('p' + n++, 'AT', service, 'F', city, lat, lon); };
  add('hair', 'WIEN', 48.21, 16.37, 10); add('plumber', 'WIEN', 48.21, 16.37, 1);
  add('hair', 'Graz', 47.07, 15.44, 6); add('hair', 'Linz', 48.31, 14.29, 4); add('hair', 'Innsbruck', 47.26, 11.39, 2);
  const a = geoAggregate(db, 'AT', categories);
  const plan = geoGapPlan(db, a, categories, { threshold: 60, perService: 2 });
  const where = id => plan.filter(p => p.services.includes(id)).map(p => p.city).sort();
  assert.deepEqual(where('plumber'), ['Graz', 'Linz'], 'not Vienna, which has one');
  assert.deepEqual(where('boiler'), ['Graz', 'Wien'], 'nowhere yet: the two busiest towns, names tidied');
  assert.deepEqual(where('hair'), [], 'hairdressers cover the territory already');
});

test('firms found by search count in the square of their town', t => {
  const db = openZrobeeCatalog(':memory:'); t.after(() => db.close());
  const put = db.prepare('insert into places(place_id,country,service,name,city,lat,lon) values (?,?,?,?,?,?,?)');
  for (let i = 0; i < 4; i++) put.run('g' + i, 'AT', 'hair', 'F', 'Graz', 47.07, 15.44);
  for (let i = 0; i < 4; i++) put.run('w' + i, 'AT', 'hair', 'F', 'Wien', 48.21, 16.37);
  const { out } = geoAggregate(db, 'AT', categories, [{ service: 'plumber', city: 'GRAZ', n: 2 }, { service: 'plumber', city: 'Nowhere', n: 5 }]);
  assert.equal(out.services.plumber.coverage, 50, 'Graz is half of the businesses');
  assert.equal(out.groups['Instalatér'].cells[0][1], 2);
});
