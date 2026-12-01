import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openZrobeeCatalog } from './lib/zrobee-catalog.mjs';
import { countryGrid, geoAggregate, geoService } from './lib/zrobee-geo.mjs';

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
