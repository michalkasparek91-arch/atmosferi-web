import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPlan } from './lib/de-agency-plan.mjs';
import { initLibrary, runLibraryPage } from './lib/zrobee-scrapers.mjs';
import { openZrobeeCatalog } from './lib/zrobee-catalog.mjs';
import { initImport, setImportSettings } from './lib/zrobee-import.mjs';
import { initProjects, createProject, getProject, updateProject, searchCategories, validateProject, projectCategories, projectCoverage,
  projectCsv, ensureSearchProfiles, runProjectImport, adminSchema, guessColumns, slugify, deleteProject } from './lib/custom-projects.mjs';

const plan = t => { const db = openPlan(':memory:'); initLibrary(db); initProjects(db); t.after(() => db.close()); return db; };
const catalogDb = t => { const db = openZrobeeCatalog(':memory:'); initImport(db); t.after(() => db.close()); return db; };
const input = { name: 'Svatební fotografové', countries: ['AT'], search: { on: true, cities: 3 },
  obory: [{ name: 'Svatební fotograf', categories: ['photography_service', 'event_photography_service', 'nonsense'], terms: ['Hochzeitsfotograf'], words: ['Hochzeitsfotografie'] }],
  destination: { kind: 'csv' } };

test('categories can be found by Czech or English words', () => {
  assert.ok(searchCategories('fotograf').some(c => c.id === 'photography_service'));
  assert.ok(searchCategories('svatební').some(c => c.id === 'event_photography_service' || c.id === 'wedding_planning'));
  assert.ok(searchCategories('plumbing').some(c => c.id === 'plumbing'));
  assert.equal(searchCategories('a').length, 0);
  assert.equal(slugify('Zrobee'), 'zrobee-1');
  assert.equal(slugify('Svatební fotografové'), 'svatebni-fotografove');
});

test('the wizard input is checked and unknown categories dropped', () => {
  const v = validateProject(input);
  assert.deepEqual(v.obory[0].categories, ['photography_service', 'event_photography_service']);
  assert.throws(() => validateProject({ ...input, countries: ['XX'] }), /zemi/);
  assert.throws(() => validateProject({ ...input, obory: [{ name: 'x', categories: [] }] }), /obor/);
  assert.throws(() => validateProject({ ...input, destination: { kind: 'admin', url: 'http://evil.test', table: 't', columns: { company: 'a', email: 'b' } } }), /supabase/);
});

test('a project gets its catalogue coverage, search profiles from its biggest cities, and a CSV', async t => {
  const db = plan(t);
  const p = await createProject(db, input);
  assert.equal(p.slug, 'svatebni-fotografove');
  const pdb = catalogDb(t);
  const put = pdb.prepare('insert into places(place_id,country,service,name,email,website,city,confidence,web_status) values (?,?,?,?,?,?,?,?,?)');
  put.run('a', 'AT', 'o1', 'Foto Wien 1', 'a@a.at', 'https://a.at', 'Wien', 0.9, 'done');
  put.run('b', 'AT', 'o1', 'Foto Wien 2', null, 'https://b.at', 'Wien', 0.9, null);
  put.run('c', 'AT', 'o1', 'Foto Graz', null, null, 'Graz', 0.9, null);
  pdb.prepare("insert into loads values('AT','2026-11-18.0',3,1)").run();
  const cov = projectCoverage(db, pdb, p, 'AT');
  assert.deepEqual([cov.totals.places, cov.totals.emails, cov.totals.websites, cov.totals.checked], [3, 1, 2, 1]);
  assert.equal(ensureSearchProfiles(db, p, pdb), 2);
  assert.deepEqual(db.prepare("select json_extract(config,'$.city') c from scraper_profiles order by id").all().map(r => r.c), ['Wien', 'Graz']);
  assert.equal(ensureSearchProfiles(db, p, pdb), 0, 'created once');
  // The Zrobee runner never picks a project's profile, the project's own does.
  const pages = [];
  const searchPage = async q => { pages.push(q); return { results: [] }; };
  await runLibraryPage(db, { categories: [] }, { searchPage });
  assert.equal(pages.length, 0);
  await runLibraryPage(db, { categories: projectCategories(p).map(c => ({ ...c, terms: ['Hochzeitsfotograf'] })) }, { searchPage, project: p.slug });
  assert.match(pages[0], /Hochzeitsfotograf "Wien"/);
  const csv = [...projectCsv(db, pdb, p, 'AT')].join('');
  assert.match(csv, /"Svatební fotograf";"Foto Wien 1";"a@a.at"/);
  assert.equal(updateProject(db, p.slug, { on: false }).on, false);
  deleteProject(db, p.slug);
  assert.equal(getProject(db, p.slug), null);
});

test('the admin step reads tables from the project API and guesses the columns', async () => {
  const fetcher = async (url, o) => {
    assert.equal(url, 'https://abc.supabase.co/rest/v1/');
    assert.equal(o.headers.apikey, 'sb_secret_abcdefghijklmnopqrstuvwxyz');
    return new Response(JSON.stringify({ definitions: { leads: { required: ['email'], properties: { id: { type: 'integer' }, company_name: { type: 'string' },
      email: { type: 'string' }, phone: { type: 'string' }, web: { type: 'string' }, obor: { type: 'string' } } } } }), { status: 200 });
  };
  const tables = await adminSchema('https://abc.supabase.co/', 'sb_secret_abcdefghijklmnopqrstuvwxyz', fetcher);
  assert.equal(tables[0].name, 'leads');
  assert.deepEqual(guessColumns(tables[0].columns), { company: 'company_name', email: 'email', phone: 'phone', website: 'web', city: '', country: '', category: 'obor', source: '' });
  await assert.rejects(adminSchema('https://abc.supabase.co', 'nope', fetcher), /klíč/);
});

test('the nightly import skips e-mails the admin table already has and marks sent businesses', async t => {
  const pdb = catalogDb(t);
  setImportSettings(pdb, { on: true, cap: 100 });
  const put = pdb.prepare('insert into places(place_id,country,service,name,email,web_email,phone,website,city,confidence) values (?,?,?,?,?,?,?,?,?,?)');
  put.run('a', 'AT', 'o1', 'A', 'a@a.at', null, '+43 1', 'https://a.at', 'Wien', 0.9);
  put.run('b', 'AT', 'o1', 'B', null, 'b@b.at', null, null, 'Graz', 0.9);
  put.run('c', 'AT', 'o1', 'C', null, null, null, null, 'Linz', 0.9);
  const project = { slug: 's', countries: ['AT'], obory: [{ id: 'o1', name: 'Fotograf' }],
    destination: { kind: 'admin', url: 'https://abc.supabase.co', table: 'leads', columns: { company: 'company_name', email: 'email', category: 'obor', source: 'zdroj' }, sourceValue: 'sber' } };
  const posted = [];
  const fetcher = async (url, o = {}) => {
    if (!o.method) return new Response(JSON.stringify([{ email: 'b@b.at' }]), { status: 200 });
    posted.push(...JSON.parse(o.body)); return new Response('', { status: 201 });
  };
  const result = await runProjectImport(pdb, project, 'sb_secret_abcdefghijklmnopqrstuvwxyz', { fetcher });
  assert.deepEqual([result.inserted, result.skipped, result.error], [1, 1, null]);
  assert.deepEqual(posted, [{ company_name: 'A', email: 'a@a.at', obor: 'Fotograf', zdroj: 'sber' }]);
  assert.equal(pdb.prepare("select admin_lead from places where place_id='a'").get().admin_lead, 'import:leads');
  const again = await runProjectImport(pdb, project, 'sb_secret_abcdefghijklmnopqrstuvwxyz', { fetcher });
  assert.equal(again.sent, 0);
});
