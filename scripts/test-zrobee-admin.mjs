import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openZrobeeCatalog, catalogCoverage } from './lib/zrobee-catalog.mjs';
import { adminConnection, syncAdmin, markPlacesInAdmin, adminCoverage, phoneKey } from './lib/zrobee-admin.mjs';

const categories = [
  { id: '11111111-1111-1111-1111-111111111111', name: 'Instalatér', category: 'Instalatér a topenář' },
  { id: '22222222-2222-2222-2222-222222222222', name: 'Výměna kotle', category: 'Instalatér a topenář' },
  { id: '33333333-3333-3333-3333-333333333333', name: 'Kominík', category: 'Instalatér a topenář' },
];
const [plumber, boiler, chimney] = categories.map(c => c.id);

// A tiny PostgREST stand-in: akvizice_kontakty pages with keyset `or`, marketing_leads by id list.
function fakeAdmin(contacts, leads) {
  const calls = [];
  const fetcher = async url => {
    const u = new URL(url), table = u.pathname.split('/').at(-1), q = u.searchParams;
    calls.push(table);
    assert.equal(u.origin, 'https://abc.supabase.co');
    let rows;
    if (table === 'akvizice_kontakty') {
      rows = contacts.filter(c => 'eq.' + c.zeme === q.get('zeme'))
        .sort((a, b) => a.aktualizovano_at.localeCompare(b.aktualizovano_at) || a.lead_id.localeCompare(b.lead_id));
      const or = q.get('or');
      if (or) {
        const [, at, id] = /gt\."([^"]+)".*lead_id\.gt\.([^)]+)\)/.exec(or);
        rows = rows.filter(c => c.aktualizovano_at > at || (c.aktualizovano_at === at && c.lead_id > id));
      }
      rows = rows.slice(0, Number(q.get('limit'))).map(({ lead_id, aktualizovano_at }) => ({ lead_id, aktualizovano_at }));
    } else {
      const ids = q.get('id').slice(4, -1).split(',');
      rows = leads.filter(l => ids.includes(l.id));
    }
    return new Response(JSON.stringify(rows), { status: 200 });
  };
  return { fetcher, calls };
}

test('the admin connection comes from the Zrobee .env and nothing else', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zrobee-'));
  assert.equal(adminConnection(dir), null);
  writeFileSync(join(dir, '.env'), 'SUPABASE_URL="https://abc.supabase.co"\nSUPABASE_SERVICE_ROLE_KEY=secret\n');
  assert.deepEqual(adminConnection(dir), { url: 'https://abc.supabase.co', key: 'secret' });
  writeFileSync(join(dir, '.env'), 'SUPABASE_URL=http://evil.example\nSUPABASE_SERVICE_ROLE_KEY=secret\n');
  assert.equal(adminConnection(dir), null);
});

test('coverage shows admin contacts and downloads not yet in the admin as two layers', async t => {
  const db = openZrobeeCatalog(':memory:'); t.after(() => db.close());
  const put = db.prepare('insert into places(place_id,country,service,name,email,phone,website,city,confidence) values (?,?,?,?,?,?,?,?,?)');
  put.run('a', 'AT', plumber, 'A', 'office@a.at', null, 'https://a.at', 'Wien', 0.9);      // same e-mail as admin lead 1
  put.run('b', 'AT', plumber, 'B', null, '+43 1 234 5678', null, 'Graz', 0.9);              // same phone as admin lead 2
  put.run('c', 'AT', boiler, 'C', 'c@c.at', null, 'https://www.c.at/kontakt', 'Linz', 0.9); // new
  const contacts = [
    { lead_id: 'l1', zeme: 'AT', aktualizovano_at: '2026-11-30T10:00:00+00:00' },
    { lead_id: 'l2', zeme: 'AT', aktualizovano_at: '2026-11-30T10:00:00+00:00' },
    { lead_id: 'l3', zeme: 'AT', aktualizovano_at: '2026-11-30T11:00:00+00:00' },
    { lead_id: 'l9', zeme: 'CZ', aktualizovano_at: '2026-11-30T11:00:00+00:00' },
  ];
  const leads = [
    { id: 'l1', email: 'Office@A.at', phone: null, website: null, subcategory_ids: [plumber], marketing_notifications: true },
    { id: 'l2', email: null, phone_norm: '+4312345678', website: null, subcategory_ids: [plumber, boiler], marketing_notifications: true },
    { id: 'l3', email: 'x@x.at', phone: null, website: 'facebook.com/x', subcategory_ids: [chimney], marketing_notifications: false },
  ];
  const admin = fakeAdmin(contacts, leads);
  const result = await syncAdmin(db, 'AT', { url: 'https://abc.supabase.co', key: 'k' }, { fetcher: admin.fetcher, pageSize: 2 });
  assert.deepEqual([result.changed, result.finished], [3, true]);
  assert.equal(await markPlacesInAdmin(db, 'AT'), 2);
  assert.deepEqual(db.prepare('select place_id, admin_lead from places order by place_id').all().map(r => [r.place_id, r.admin_lead]),
    [['a', 'l1'], ['b', 'l2'], ['c', null]]);

  const cov = catalogCoverage(db, 'AT', categories, new Map(), adminCoverage(db, 'AT', categories));
  const g = cov.groups[0];
  assert.equal(g.adminCovered, 3, 'admin has plumber, boiler and chimney');
  assert.equal(g.covered, 3);
  assert.equal(g.admin.firms, 3, 'a lead in two subcategories of one category counts once');
  assert.equal(g.firms, 4, 'three in the admin plus one new download');
  assert.equal(g.contacts, 3, 'admin e-mails (l1, l3) plus the new one');
  assert.deepEqual([cov.admin.firms, cov.admin.emails, cov.admin.marketing], [3, 2, 2]);

  // Next run only asks for what changed after the cursor; a contact that left the market goes on the weekly pass.
  contacts.push({ lead_id: 'l4', zeme: 'AT', aktualizovano_at: '2026-11-30T12:00:00+00:00' });
  leads.push({ id: 'l4', email: 'c@c.at', subcategory_ids: [boiler], marketing_notifications: true });
  const again = await syncAdmin(db, 'AT', { url: 'https://abc.supabase.co', key: 'k' }, { fetcher: admin.fetcher, pageSize: 2 });
  assert.equal(again.changed, 1);
  await markPlacesInAdmin(db, 'AT');
  assert.equal(db.prepare("select admin_lead from places where place_id='c'").get().admin_lead, 'l4');

  contacts.splice(0, 1);
  const weekly = await syncAdmin(db, 'AT', { url: 'https://abc.supabase.co', key: 'k' }, { fetcher: admin.fetcher, pageSize: 2, now: Date.now() + 8 * 86400000 });
  assert.equal(weekly.finished, true);
  assert.deepEqual(db.prepare('select lead_id from admin_leads order by lead_id').all().map(r => r.lead_id), ['l2', 'l3', 'l4']);
});

test('phone keys ignore formatting and country prefix', () => {
  assert.equal(phoneKey('+43 1 234 5678'), phoneKey('012345678'));
  assert.equal(phoneKey('12'), null);
});
