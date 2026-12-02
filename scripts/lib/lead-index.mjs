import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { leadKinds } from './business-lead-taxonomy.mjs';
import { readProjectSetting, writeProjectSetting } from './de-agency-plan.mjs';

// A searchable index of every contact sent to the Atmosferi admin, keyed by the search term
// that found it. The batch files stay the source of truth; the index only reads them once.
const batchName = /^batch-(\d{13})-\d+-\d{2}\.json$/;
const kindByLabel = Object.fromEntries(Object.entries(leadKinds).map(([kind, label]) => [label, kind]));
export const overtureTerm = 'Overture Places';
export const unknownTerm = 'Starší kontakty bez termínu';
// Where a contact came from. Catalogues are kept apart from search terms in the overview.
export const catalogSources = ['Overture Places', 'OpenStreetMap', 'Bing Maps'];
const engineNames = { seznam: 'Seznam', bing: 'Bing', serper: 'Google', recheck: 'Nové prověření', overture: 'Overture Places' };
export const engineName = engine => engineNames[engine] || (engine ? engine : 'Starší dotazy bez označení');
const indexVersion = 2;

export function initLeadIndex(db) {
  if (readProjectSetting(db, 'lead_index_version', 0) !== indexVersion) {
    // The index is only a cache of the batch files: rebuild it when its shape changes.
    db.exec('drop table if exists lead_index; drop table if exists lead_index_files;');
    writeProjectSetting(db, 'lead_index_version', indexVersion);
  }
  db.exec(`create table if not exists lead_index(batch text not null, row integer not null, country text, term text, source text, kind text,
      specialty text, review integer, company text, email text, website text, city text, found_for text, phone text,
      email_source text, at integer, primary key(batch,row));
    create index if not exists lead_index_term on lead_index(country, term, at);
    create table if not exists lead_index_files(batch text primary key, folder text);`);
}

export function parseNotes(notes = '') {
  const fields = {};
  for (const line of String(notes).split(/\r?\n/)) {
    const match = line.match(/^([^:]{2,40}):\s*(.*)$/);
    if (match && !(match[1] in fields)) fields[match[1].trim()] = match[2].trim();
  }
  return fields;
}

export function leadFromRow(row, batch, fallbackTerm) {
  const notes = parseNotes(row.notes);
  const country = notes['Cílová země']?.match(/\(([A-Z]{2})\)\s*$/)?.[1] || 'DE';
  const catalog = (row.notes || '').match(/^Katalog: (.+?) \(/m)?.[1];
  const overture = Boolean(catalog) || /Overture Maps Places/.test(row.notes || '');
  const engine = String(row.source_name || '').split(':')[1];
  const source = catalog || (/Overture Maps Places/.test(row.notes || '') ? 'Overture Places' : engine ? engineName(engine) : 'Nezaznamenaný zdroj');
  const foundFor = (row.notes || '').match(/nalezeno při hledání pro: ([^\r\n]+)/)?.[1] ?? null;
  return {
    country, source, term: notes['Hledaný výraz'] || (overture ? overtureTerm : fallbackTerm || unknownTerm),
    kind: kindByLabel[notes['Obor']] || null, specialty: notes['Specializace'] || '',
    review: /k ověření/.test(notes['Zařazení'] || '') ? 1 : 0,
    company: row.company_name || '', email: row.email || '', website: row.website || '', city: row.city || '',
    found_for: foundFor, phone: notes['Telefon'] || '', email_source: notes['Zdroj e-mailu'] || '',
    at: Number(batch.match(batchName)?.[1]) || null,
  };
}

let lastRefresh = 0, refreshing = null;
export function refreshLeadIndex(db, workDir, { force = false } = {}) {
  if (refreshing) return refreshing;
  if (!force && Date.now() - lastRefresh < 30000) return Promise.resolve(0);
  lastRefresh = Date.now(); // Back off after a busy writer even if the refresh fails.
  refreshing = (async () => {
    const folders = ['pending', 'imported'].map(name => join(workDir, name));
    const files = new Map(db.prepare('select batch, folder from lead_index_files').all().map(r => [r.batch, r.folder]));
    const known = new Set(files.keys());
    const moved = db.prepare("update lead_index_files set folder='imported' where batch=?");
    const termOf = db.prepare('select term from import_batch_terms where batch=?');
    const put = db.prepare(`insert or replace into lead_index(batch,row,country,term,source,kind,specialty,review,company,email,website,city,found_for,phone,email_source,at)
      values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const done = db.prepare('insert or ignore into lead_index_files values(?,?)');
    let added = 0;
    for (const folder of folders) {
      let names;
      const imported = folder.endsWith('imported');
      try { names = (await readdir(folder)).filter(name => batchName.test(name)); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      // Batches indexed while waiting in "pending" are marked once the importer moves them.
      if (imported) for (const name of names) if (files.get(name) === 'pending') { moved.run(name); files.set(name, 'imported'); }
      names = names.filter(name => !known.has(name));
      for (const name of names) {
        let rows;
        try { rows = JSON.parse(await readFile(join(folder, name), 'utf8')); }
        catch { continue; } // Moved from pending to imported meanwhile: picked up from the other folder.
        if (!Array.isArray(rows)) continue;
        const fallback = termOf.get(name)?.term;
        db.exec('begin immediate');
        try {
          rows.forEach((row, index) => {
            const lead = leadFromRow(row, name, fallback);
            put.run(name, index, lead.country, lead.term, lead.source, lead.kind, lead.specialty, lead.review, lead.company, lead.email,
              lead.website, lead.city, lead.found_for, lead.phone, lead.email_source, lead.at);
          });
          done.run(name, imported ? 'imported' : 'pending');
          db.exec('commit');
        } catch (error) { db.exec('rollback'); throw error; }
        known.add(name);
        added += rows.length;
      }
    }
    lastRefresh = Date.now();
    return added;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

// Contacts per country and term, with how many the admin confirmed as new records.
export function leadCounts(db) {
  return db.prepare(`select l.country, l.term, l.source, count(*) leads, sum(r.batch is null and f.folder='pending') waiting,
      sum(case when r.inserted >= b.n then 1 else 0 end) added, max(l.at) last
    from lead_index l join (select batch, count(*) n from lead_index group by batch) b on b.batch=l.batch
    left join import_receipts r on r.batch=l.batch left join lead_index_files f on f.batch=l.batch group by l.country, l.term, l.source`).all();
}

export function leadList(db, { country, term, source, query, limit = 300 }) {
  const filters = ['l.country=?'], params = [country];
  if (term) {
    // A search term lists what the search found; catalogue hits with the same trade label belong to their catalogue.
    filters.push(`l.term=? and l.source not in (${catalogSources.map(() => '?').join(',')})`); params.push(term, ...catalogSources);
  }
  if (source) { filters.push('l.source=?'); params.push(source); }
  if (query) {
    filters.push('(l.company like ? or l.email like ? or l.website like ? or l.city like ? or l.specialty like ?)');
    params.push(...Array(5).fill('%' + query.replace(/[%_]/g, '') + '%'));
  }
  return db.prepare(`select l.*, r.inserted, r.confirmed, b.n batch_size, f.folder from lead_index l
      join (select batch, count(*) n from lead_index group by batch) b on b.batch=l.batch
      left join lead_index_files f on f.batch=l.batch
      left join import_receipts r on r.batch=l.batch where ${filters.join(' and ')}
      order by l.at desc, l.row limit ?`).all(...params, Math.min(1000, limit)).map(row => ({
    company: row.company, email: row.email, website: row.website, city: row.city, foundFor: row.found_for,
    term: row.term, source: row.source, kind: row.kind, specialty: row.specialty, review: Boolean(row.review), phone: row.phone,
    emailSource: row.email_source, at: row.at,
    status: row.inserted == null ? (row.folder === 'imported' ? 'sent' : 'waiting') : row.inserted >= row.batch_size ? 'added' : row.inserted === 0 ? 'duplicate' : 'partial',
  }));
}
