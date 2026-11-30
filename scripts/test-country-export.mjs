import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlan } from './lib/de-agency-plan.mjs';
import { initLeadIndex, refreshLeadIndex } from './lib/lead-index.mjs';
import { initLibrary } from './lib/zrobee-scrapers.mjs';
import { atmosferiCountryCsv, zrobeeCountryCsv } from './lib/country-export.mjs';

test('country CSV lists every contact with its classification, source and admin state', async t => {
  const db = openPlan(':memory:'); t.after(() => db.close());
  initLeadIndex(db);
  const dir = mkdtempSync(join(tmpdir(), 'csv-'));
  mkdirSync(join(dir, 'imported'));
  writeFileSync(join(dir, 'imported', 'batch-1796000000000-1-01.json'), JSON.stringify([{ company_name: '=Agentur', email: 'a@a.de', website: 'https://a.de', city: 'Köln',
    source_name: 'pc-lead-finder:seznam', notes: 'Telefon: +49221\nObor: Marketingová agentura\nSpecializace: SEO\nHledaný výraz: SEO Agentur\nCílová země: Německo (DE)' }]));
  db.prepare('insert into import_receipts values (?,?,?)').run('batch-1796000000000-1-01.json', Date.now(), 1);
  await refreshLeadIndex(db, dir, { force: true });
  const lines = atmosferiCountryCsv(db, 'DE').trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^"'=Agentur";"a@a.de";"'\+49221";"https:\/\/a.de";"Köln";"";"Marketingová agentura";"SEO";"";"Seznam";"SEO Agentur";"Přidáno do adminu"/);
  assert.equal(atmosferiCountryCsv(db, 'AT').trim().split('\r\n').length, 1);
});

test('Zrobee country CSV joins all profiles of the country', t => {
  const db = openPlan(':memory:'); t.after(() => db.close());
  initLibrary(db);
  db.prepare("insert into scraper_profiles(id,name,config) values (1,'Praha',?),(2,'Wien',?)").run(JSON.stringify({ country: 'CZ', city: 'Praha', engine: 'seznam' }), JSON.stringify({ country: 'AT', city: 'Wien', engine: 'bing' }));
  db.prepare("insert into scraper_tasks(profile,service,term) values (1,'s1','Instalatér'),(2,'s1','Installateur')").run();
  db.prepare("insert into scraper_results values (1,'s1','a.cz','A','a@a.cz',null,'https://a.cz','Praha','https://a.cz'),(2,'s1','b.at','B','b@b.at',null,'https://b.at','Wien','https://b.at')").run();
  const csv = zrobeeCountryCsv(db, 'AT', { categories: [{ id: 's1', name: 'Instalatér', category: 'Instalatér a topenář' }] });
  assert.deepEqual(csv.trim().split('\r\n').slice(1).map(l => l.split(';')[3]), ['"B"']);
});
