import assert from 'node:assert/strict';
import test from 'node:test';
import { adminSafeRows, drainDirectQueue } from './lib/de-agency-background.mjs';
import { adminRow } from './find-business-leads.mjs';

test('re-checked rows go to the admin under an accepted source', () => {
  const row = adminRow({ company: 'A', email: { value: 'a@a.de' }, website: 'https://a.de', engine: 'recheck', city: 'Berlin' }, 'auto');
  assert.equal(row.source_name, 'pc-lead-finder:seznam');
  assert.deepEqual(adminSafeRows([{ source_name: 'pc-lead-finder:recheck' }, { source_name: 'pc-lead-finder:overture' }]).map(r => r.source_name),
    ['pc-lead-finder:seznam', 'pc-lead-finder:overture']);
});

test('a refused batch is set aside and the queue goes on', async () => {
  const queue = [{ batch: 'b1', rows: [{ source_name: 'x' }] }, { batch: 'b2', rows: [{ source_name: 'pc-lead-finder:bing' }, {}] }];
  const done = [], refused = [];
  const result = await drainDirectQueue(5, {
    next: async () => queue.shift(), acknowledge: async b => done.push(b), reject: async b => refused.push(b),
    connect: async () => async rows => { if (rows.length === 1) throw new Error('Import kontaktů HTTP 400.'); return rows.length; },
  });
  assert.deepEqual(refused, ['b1']);
  assert.deepEqual(done, ['b2']);
  assert.equal(result.inserted, 2);
});
