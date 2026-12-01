import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openZrobeeCatalog } from './lib/zrobee-catalog.mjs';
import { importCandidates, importDue, importRow, runImport, importState, setImportSettings } from './lib/zrobee-import.mjs';

const plumber = '11111111-1111-1111-1111-111111111111', boiler = '22222222-2222-2222-2222-222222222222';
const id = n => `0000000${n}-0000-0000-0000-000000000000`;
function catalog(t) {
  const db = openZrobeeCatalog(':memory:'); t.after(() => db.close());
  const put = db.prepare(`insert into places(place_id,country,service,category,name,email,phone,website,city,confidence,web_email,web_source,web_services,admin_lead)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  put.run(id(1), 'AT', plumber, 'plumber', 'Installateur A', null, '+43 1 2345678', 'https://a.at', 'Wien', 0.9, 'office@a.at', 'https://a.at/kontakt', JSON.stringify([plumber, boiler]), null);
  put.run(id(2), 'AT', plumber, 'plumber', 'B', 'b@b.at', null, null, 'Graz', 0.95, null, null, null, null);
  put.run(id(3), 'AT', plumber, 'plumber', 'C ohne Mail', null, '+43 1 999', null, 'Linz', 0.9, null, null, null, null);
  put.run(id(4), 'AT', plumber, 'plumber', 'D im Admin', null, null, 'https://d.at', 'Wien', 0.9, 'd@d.at', 'https://d.at', null, 'lead-d');
  put.run(id(5), 'AT', plumber, 'plumber', 'E im Admin mit Mail', 'e@e.at', null, null, 'Wien', 0.9, null, null, null, 'lead-e');
  put.run(id(6), 'DE', plumber, 'plumber', 'F', 'f@f.de', null, null, 'Köln', 0.9, null, null, null, null);
  db.prepare("insert into admin_leads(lead_id,country,email) values ('lead-d','AT',null),('lead-e','AT','e@e.at')").run();
  return db;
}

test('only businesses with an e-mail the admin lacks are sent, new ones first', t => {
  const db = catalog(t);
  assert.deepEqual(importCandidates(db, 'AT', 10).map(p => p.name), ['B', 'Installateur A', 'D im Admin']);
  const row = importRow(importCandidates(db, 'AT', 10)[1]);
  assert.equal(row.email, 'office@a.at');
  assert.equal(row.email_source, 'https://a.at/kontakt');
  assert.deepEqual(row.web_ids, [boiler]);
  assert.equal(importRow(importCandidates(db, 'AT', 10)[2]).lead_id, 'lead-d');
});

test('a run sends batches, records every answer and links new contacts at once', async t => {
  const db = catalog(t);
  const sent = [];
  const fetcher = async (url, options) => {
    assert.match(url, /\/rest\/v1\/rpc\/commit_katalog_firem$/);
    assert.equal(JSON.parse(options.body).p_zeme, 'AT');
    const rows = JSON.parse(options.body).p_rows;
    sent.push(rows.length);
    return new Response(JSON.stringify(rows.map((r, i) => r.name === 'B' ? { lead_index: i + 1, lead_id: null, status: 'skipped', error_message: 'Email belongs to a contact in another market' }
      : { lead_index: i + 1, lead_id: 'new-' + i, status: r.lead_id ? 'merged' : 'inserted', error_message: null })), { status: 200 });
  };
  const result = await runImport(db, 'AT', { url: 'https://abc.supabase.co', key: 'k' }, { fetcher, cap: 300 });
  assert.deepEqual([result.inserted, result.merged, result.skipped, result.failed, result.error], [1, 1, 1, 0, null]);
  assert.deepEqual(sent, [3]);
  assert.equal(db.prepare(`select admin_lead from places where place_id='${id(1)}'`).get().admin_lead, 'new-1');
  assert.equal(importCandidates(db, 'AT', 10).length, 0, 'nothing is sent twice');
  const state = importState(db, 'AT', true);
  assert.deepEqual([state.pending, state.inserted, state.merged, state.last.reasons['Email belongs to a contact in another market']], [0, 1, 1, 1]);
});

test('a slow admin stops the run after that batch; there is a pause between batches', async t => {
  const db = catalog(t);
  const sent = [], waits = [];
  let clock = 0;
  const realNow = Date.now;
  Date.now = () => realNow() + clock; t.after(() => { Date.now = realNow; });
  // Batches of one: the first answers at once, the second takes 12 s, so the third is left for next time.
  const fetcher = async (url, options) => {
    const rows = JSON.parse(options.body).p_rows;
    sent.push(rows.length);
    if (sent.length === 2) clock += 12000;
    return new Response(JSON.stringify(rows.map((r, i) => ({ lead_index: i + 1, lead_id: 'n' + sent.length, status: 'inserted', error_message: null }))), { status: 200 });
  };
  const result = await runImport(db, 'AT', { url: 'https://abc.supabase.co', key: 'k' }, { fetcher, cap: 3, batch: 1, wait: async ms => { waits.push(ms); } });
  assert.deepEqual(sent, [1, 1]);
  assert.deepEqual(waits, [1500]);
  assert.ok(result.reasons['Admin odpovídal pomalu, zbytek příště']);
  assert.equal(importCandidates(db, 'AT', 10).length, 1, 'the rest waits for the next run');
});

test('Austria falls back to the older admin function until the multi-market one is deployed', async t => {
  const db = catalog(t);
  const called = [];
  const fetcher = async (url, options) => {
    called.push(url.split('/').at(-1));
    if (url.endsWith('/commit_katalog_firem')) return new Response(JSON.stringify({ code: 'PGRST202' }), { status: 404 });
    const rows = JSON.parse(options.body).p_rows;
    return new Response(JSON.stringify(rows.map((r, i) => ({ lead_index: i + 1, lead_id: 'x' + i, status: 'inserted', error_message: null }))), { status: 200 });
  };
  const result = await runImport(db, 'AT', { url: 'https://abc.supabase.co', key: 'k' }, { fetcher });
  assert.equal(result.inserted, 3);
  assert.deepEqual(called, ['commit_katalog_firem', 'commit_katalog_firem_at']);
});

test('a missing admin migration is reported plainly and nothing is marked as sent', async t => {
  const db = catalog(t);
  const fetcher = async () => new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }), { status: 404 });
  const result = await runImport(db, 'AT', { url: 'https://abc.supabase.co', key: 'k' }, { fetcher });
  assert.match(result.error, /migrace/);
  assert.equal(importCandidates(db, 'AT', 10).length, 3);
});

test('the night run happens once a day after the set hour and can be switched off', t => {
  const db = catalog(t);
  const at = h => new Date(2026, 11, 1, h, 5).getTime();
  assert.equal(importDue(db, 'AT', at(1)), false);
  assert.equal(importDue(db, 'AT', at(2)), true);
  db.prepare("insert into import_runs(country,started,finished,trigger) values('AT',?,?,'night')").run(at(2), at(2));
  assert.equal(importDue(db, 'AT', at(23)), false);
  assert.equal(importDue(db, 'AT', at(2) + 86400000), true);
  setImportSettings(db, { on: false });
  assert.equal(importDue(db, 'AT', at(2) + 86400000), false);
});
