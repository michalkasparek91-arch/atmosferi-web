// The admin button fills up while the panel's copy of the admin is read: contacts read / admin's count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initAdminMirror, adminProgress } from './lib/zrobee-admin.mjs';

test('admin progress: running full pass counts only this pass, finished countries count whole', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('create table places(id text)');
  initAdminMirror(db);
  assert.deepEqual(adminProgress(db), { countries: [], syncing: false, read: 0, total: 0, share: 1 });
  db.exec(`insert into admin_sync(country,pass,full_running,full_at,status,total) values('CZ',2,1,100,'running',4),('AT',1,0,100,'ready',2)`);
  const add = db.prepare('insert into admin_leads(lead_id,country,pass) values(?,?,?)');
  add.run('a', 'CZ', 1); add.run('b', 'CZ', 2); add.run('c', 'CZ', 2); add.run('d', 'AT', 1); add.run('e', 'AT', 1);
  const p = adminProgress(db);
  assert.equal(p.syncing, true);
  assert.equal(p.read, 4); assert.equal(p.total, 6);
  assert.equal(p.countries.find(c => c.country === 'CZ').read, 2);
  db.exec("update admin_sync set full_running=0,status='ready' where country='CZ'");
  assert.equal(adminProgress(db).share, 1);
});
