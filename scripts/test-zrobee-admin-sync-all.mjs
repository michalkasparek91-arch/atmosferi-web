import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openZrobeeCatalog } from './lib/zrobee-catalog.mjs';
import { syncAdminAll } from './lib/zrobee-admin.mjs';

// PostgREST stand-in that understands zeme=eq.X and zeme=in.(X,Y) and records every request.
function fakeAdmin(contacts, leads) {
  const calls = [];
  const fetcher = async url => {
    const u = new URL(url), table = u.pathname.split('/').at(-1), q = u.searchParams;
    calls.push(table + (q.get('zeme') ? ' ' + q.get('zeme') : ''));
    let rows;
    if (table === 'akvizice_kontakty') {
      const z = q.get('zeme'), allowed = z.startsWith('in.') ? z.slice(4, -1).split(',') : [z.slice(3)];
      rows = contacts.filter(c => allowed.includes(c.zeme)).sort((a, b) => a.aktualizovano_at.localeCompare(b.aktualizovano_at) || a.lead_id.localeCompare(b.lead_id));
      const or = q.get('or');
      if (or) { const [, at, id] = /gt\."([^"]+)".*lead_id\.gt\.([^)]+)\)/.exec(or); rows = rows.filter(c => c.aktualizovano_at > at || (c.aktualizovano_at === at && c.lead_id > id)); }
      rows = rows.slice(0, Number(q.get('limit'))).map(({ lead_id, zeme, aktualizovano_at }) => ({ lead_id, zeme, aktualizovano_at }));
    } else rows = leads.filter(l => q.get('id').slice(4, -1).split(',').includes(l.id));
    return new Response(JSON.stringify(rows), { status: 200 });
  };
  return { fetcher, calls };
}
const conn = { url: 'https://abc.supabase.co', key: 'k' };

test('the admin is read gently: one full pass per run, then one shared request for all countries', async t => {
  const db = openZrobeeCatalog(':memory:'); t.after(() => db.close());
  const contacts = [
    { lead_id: 'a1', zeme: 'AT', aktualizovano_at: '2026-11-30T10:00:00Z' },
    { lead_id: 'r1', zeme: 'RS', aktualizovano_at: '2026-11-30T10:05:00Z' },
    { lead_id: 'c1', zeme: 'CZ', aktualizovano_at: '2026-11-30T10:06:00Z' },
  ];
  const leads = [{ id: 'a1', email: 'a@a.at' }, { id: 'r1', email: 'r@r.rs' }, { id: 'a2', email: 'b@b.at' }, { id: 'c1', email: 'c@c.cz' }];
  const admin = fakeAdmin(contacts, leads);
  // First runs: each country gets its own first full pass, one per run.
  assert.deepEqual((await syncAdminAll(db, ['RS', 'AT'], conn, { fetcher: admin.fetcher })).changed.sort(), ['AT']);
  assert.deepEqual((await syncAdminAll(db, ['RS', 'AT'], conn, { fetcher: admin.fetcher })).changed.sort(), ['RS']);
  admin.calls.length = 0;
  // Nothing new: exactly one request to the admin for both countries.
  assert.deepEqual((await syncAdminAll(db, ['RS', 'AT'], conn, { fetcher: admin.fetcher })).changed, []);
  assert.deepEqual(admin.calls, ['akvizice_kontakty in.(AT,RS)']);
  // A change in Austria arrives through the shared request; Czechia is never read.
  contacts.push({ lead_id: 'a2', zeme: 'AT', aktualizovano_at: '2026-11-30T12:00:00Z' });
  admin.calls.length = 0;
  assert.deepEqual((await syncAdminAll(db, ['RS', 'AT'], conn, { fetcher: admin.fetcher })).changed, ['AT']);
  assert.deepEqual(admin.calls, ['akvizice_kontakty in.(AT,RS)', 'marketing_leads']);
  assert.deepEqual(db.prepare('select lead_id,country from admin_leads order by lead_id').all().map(r => r.lead_id + r.country), ['a1AT', 'a2AT', 'r1RS']);
  // A month later one country gets its full re-read again; contacts gone from the admin disappear.
  contacts.splice(0, 1);
  await syncAdminAll(db, ['RS', 'AT'], conn, { fetcher: admin.fetcher, now: Date.now() + 31 * 86400000 });
  await syncAdminAll(db, ['RS', 'AT'], conn, { fetcher: admin.fetcher, now: Date.now() + 31 * 86400000 });
  assert.deepEqual(db.prepare('select lead_id from admin_leads order by lead_id').all().map(r => r.lead_id), ['a2', 'r1']);
});
