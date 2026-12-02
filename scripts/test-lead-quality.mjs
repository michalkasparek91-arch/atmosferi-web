import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {openZrobeeCatalog,catalogCoverage,catalogPlaces,catalogCsv,enrichCatalogBatch} from './lib/zrobee-catalog.mjs';
import {geoAggregate} from './lib/zrobee-geo.mjs';
import {importCandidates} from './lib/zrobee-import.mjs';
import {findSiteContact,websiteUrl} from './lib/business-lead-web.mjs';
import {markSharedPhones,qualifiedSearch} from './lib/lead-quality.mjs';
const pool=JSON.parse(readFileSync(new URL('./zrobee-overture-map.json',import.meta.url))).map.swimming_pool;
const categories=[{id:pool,name:'Instalace a servis bazénů',category:'Zahrada',phrases:[]}];

test('a venue only becomes a provider after its website confirms the specific service', async t=>{
  const db=openZrobeeCatalog(':memory:');t.after(()=>db.close());
  const add=db.prepare("insert into places(place_id,country,service,category,name,email,lat,lon,website,web_status) values(?,'AT',?,'swimming_pool',?,?,48.21,16.37,?,'email')");
  for(const name of ['Freibad','Poolbauer'])add.run(name,pool,name,name+'@example.at','https://'+name.toLowerCase()+'.at');
  const results=()=>catalogPlaces(db,{country:'AT',service:pool}).map(r=>r.name);
  assert.deepEqual(results(),[]);
  assert.equal(geoAggregate(db,'AT',categories).out.all.coverage,0);
  assert.equal(catalogCoverage(db,'AT',categories).covered,0);
  assert.deepEqual(importCandidates(db,'AT',10),[]);
  assert.doesNotMatch([...catalogCsv(db,'AT',categories)].join(''),/Freibad/);
  const crawl=async site=>{site.offerText=site.title==='Freibad'?'Freibad Eintrittspreise':'Wir bieten Poolbau und Poolwartung'; site.webOutcome='noContact';return null;};
  for(let i=0;i<2;i++)await enrichCatalogBatch(db,{countries:['AT'],categories,crawl});
  assert.deepEqual(results(),['Poolbauer']);
  assert.equal(catalogCoverage(db,'AT',categories).covered,1);
  assert.equal(geoAggregate(db,'AT',categories).out.all.cells[0][1],1);
  assert.deepEqual(importCandidates(db,'AT',10).map(p=>p.name),['Poolbauer']);
  assert.equal(await enrichCatalogBatch(db,{countries:['AT'],categories,crawl}),0);
});

test('same country, separate website owners and one phone stay out of automatic import', t=>{
  const db=openZrobeeCatalog(':memory:');t.after(()=>db.close());
  const add=db.prepare("insert into places(place_id,country,service,email,phone,website) values(?,'AT','plumber',?,?,?)");
  add.run('a','a@a.at','01 1234567','https://a.at/kontakt');
  add.run('b','b@b.at','+43 1 1234567','http://b.at');
  add.run('c','c@c.at','01 9999999','https://c.at');
  assert.deepEqual(importCandidates(db,'AT',10).map(p=>p.place_id),['c']);
});

test('directory records are retained for audit but do not enter search output; common phones are marked',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec("create table scraper_results(host text,phone text);insert into scraper_results values('najdemeto.cz','123456789'),('aquaplumb.cz','800555100'),('aquaplumb.eu','+420 800 555 100')");
  const rows=markSharedPhones(db.prepare(`select * from ${qualifiedSearch}`).all(),'CZ');
  assert.equal(rows.length,2);
  assert.ok(rows.every(r=>r.sharedPhone));
  assert.equal(websiteUrl('https://www.najdemeto.cz'),null);
});

test('editorial and booking results do not consume a website check or supply a contact after a redirect',async()=>{
  const site={url:new URL('https://cs.readytotrip.com/hotel'),type:'marketing',country:'DE'};
  assert.equal(await findSiteContact(site,{read:()=>assert.fail('unexpected fetch')}),null);
  assert.equal(site.webOutcome,'identity');
  site.url=new URL('https://agentur.example');
  let requests=0;
  assert.equal(await findSiteContact(site,{read:()=>{requests++;return {url:new URL('https://commons.wikimedia.org/wiki/Firma')};}}),null);
  assert.equal(requests,1);
  assert.equal(site.webOutcome,'identity');
  assert.ok(websiteUrl('https://agentur-booking.com/kontakt'));
});

