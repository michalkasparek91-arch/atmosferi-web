import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlan } from './lib/de-agency-plan.mjs';
import { initLeadIndex, refreshLeadIndex, leadList, leadCounts, leadFromRow } from './lib/lead-index.mjs';

const row = (email, term, extra = '') => ({ company_name: 'Agentur ' + email, email, website: 'https://' + email.split('@')[1], city: 'Köln',
  notes: `Telefon: +49221123\nObor: Marketingová agentura\nSpecializace: SEO, Reklama\n${term ? 'Hledaný výraz: ' + term + '\n' : ''}Cílová země: Německo (DE)${extra}` });

test('contacts are linked to their search term, classification and admin result', async t => {
  const db = openPlan(':memory:'); t.after(() => db.close());
  initLeadIndex(db);
  const dir = mkdtempSync(join(tmpdir(), 'leads-'));
  mkdirSync(join(dir, 'pending')); mkdirSync(join(dir, 'imported'));
  writeFileSync(join(dir, 'imported', 'batch-1796000000000-1-01.json'), JSON.stringify([row('a@a.de', 'SEO Agentur'), row('b@b.de', 'SEO Agentur')]));
  writeFileSync(join(dir, 'pending', 'batch-1796000000001-1-01.json'), JSON.stringify([row('c@c.de', 'Werbeagentur', '\nSídlo mimo hledané město · nalezeno při hledání pro: Bonn')]));
  db.prepare('insert into import_receipts values (?,?,?)').run('batch-1796000000000-1-01.json', Date.now(), 2);
  assert.equal(await refreshLeadIndex(db, dir, { force: true }), 3);
  const seo = leadList(db, { country: 'DE', term: 'SEO Agentur' });
  assert.deepEqual(seo.map(l => [l.email, l.status, l.specialty, l.kind]), [['a@a.de', 'added', 'SEO, Reklama', 'marketing'], ['b@b.de', 'added', 'SEO, Reklama', 'marketing']]);
  const [moved] = leadList(db, { country: 'DE', term: 'Werbeagentur' });
  assert.equal(moved.status, 'waiting'); assert.equal(moved.foundFor, 'Bonn');
  renameSync(join(dir, 'pending', 'batch-1796000000001-1-01.json'), join(dir, 'imported', 'batch-1796000000001-1-01.json'));
  await refreshLeadIndex(db, dir, { force: true });
  assert.equal(leadList(db, { country: 'DE', term: 'Werbeagentur' })[0].status, 'sent');
  assert.equal(leadList(db, { country: 'DE', query: 'c.de' }).length, 1);
  assert.deepEqual(leadCounts(db).map(c => [c.term, c.leads, c.added]).sort(), [['SEO Agentur', 2, 2], ['Werbeagentur', 1, 0]]);
});

test('each contact keeps its source; catalogue hits do not count for the search term', async t => {
  const db = openPlan(':memory:'); t.after(() => db.close());
  initLeadIndex(db);
  const dir = mkdtempSync(join(tmpdir(), 'leads-'));
  mkdirSync(join(dir, 'imported'));
  const search = { ...row('s@s.de', 'Werbeagentur'), source_name: 'pc-lead-finder:seznam' };
  const overture = { ...row('o@o.de', 'Werbeagentur', '\nOverture Maps Places 2026-11-18.0, GERS 1 (meta, Overture).'), source_name: 'pc-lead-finder:overture' };
  const osm = { ...row('m@m.de', 'Werbeagentur', '\nKatalog: OpenStreetMap (osm:node/1).'), source_name: 'pc-lead-finder:overture' };
  writeFileSync(join(dir, 'imported', 'batch-1796000000000-1-01.json'), JSON.stringify([search, overture, osm]));
  await refreshLeadIndex(db, dir, { force: true });
  assert.deepEqual(leadList(db, { country: 'DE', term: 'Werbeagentur' }).map(l => l.email), ['s@s.de']);
  assert.deepEqual(leadList(db, { country: 'DE', source: 'OpenStreetMap' }).map(l => l.email), ['m@m.de']);
  assert.deepEqual(leadCounts(db).map(c => c.source).sort(), ['OpenStreetMap', 'Overture Places', 'Seznam']);
});

test('older rows without a term fall back to the batch term or a clear label', () => {
  assert.equal(leadFromRow(row('x@x.de', ''), 'batch-1796000000000-1-01.json', 'Digitalagentur').term, 'Digitalagentur');
  assert.equal(leadFromRow(row('x@x.de', ''), 'batch-1796000000000-1-01.json').term, 'Starší kontakty bez termínu');
  assert.equal(leadFromRow(row('x@x.de', '', '\nOverture Maps Places 2025, GERS 1 (x).'), 'batch-1796000000000-1-01.json').term, 'Overture Places');
});
