import { findSiteContact } from './business-lead-web.mjs';
import { termsByKind } from './business-lead-taxonomy.mjs';
import { markets } from './business-lead-markets.mjs';
import { phraseClassifier } from './scraper-checks.mjs';
import { readProjectSetting, writeProjectSetting } from './de-agency-plan.mjs';

// Bump when the website contact logic changes enough that earlier misses deserve another visit.
export const recheckVersion = 2;
const priority = `case old_outcome when 'city' then 0 when 'phoneOnly' then 1 when 'noContact' then 2 when 'category' then 3
  when 'identity' then 4 when 'country' then 5 when 'parseError' then 6 when 'unreadable' then 7 when 'access' then 8
  when 'rateLimited' then 8 else 9 end`;

export function initRecheck(db) {
  db.exec(`create table if not exists web_recheck(id integer primary key, project text not null, key text not null unique,
      host text not null, url text not null, input text not null, old_outcome text, status text not null default 'pending',
      outcome text, email text, city text, attempts integer not null default 0, queued integer, finished integer);
    create index if not exists web_recheck_queue on web_recheck(project, status);
    create index if not exists recheck_summary on web_recheck(project,status,outcome);`);
  // A dashboard restart interrupts running checks; they simply go back to the queue.
  if (db.prepare("select 1 from web_recheck where status='running' limit 1").get())
    db.exec("update web_recheck set status='pending' where status='running'");
  // The first release waited on database locks while websites were loading, so pages timed out.
  // Those "unreadable" results are not trustworthy: check them once more.
  if (!readProjectSetting(db, 'web_recheck_requeue_v1')) {
    db.exec("update web_recheck set status='pending', attempts=0, outcome=null where status='done' and outcome in ('unreadable','timeout','error')");
    writeProjectSetting(db, 'web_recheck_requeue_v1', true);
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// Write in one short transaction and retry later if the collector holds the database.
async function write(db, apply) {
  for (let attempt = 0; ; attempt++) {
    try {
      db.exec('begin immediate');
      try { const result = apply(); db.exec('commit'); return result; }
      catch (error) { db.exec('rollback'); throw error; }
    } catch (error) {
      if (!/locked|busy/i.test(error.message) || attempt >= 8) throw error;
      await sleep(1500 + attempt * 1000);
    }
  }
}

function kindOf(term) {
  return Object.entries(termsByKind).find(([, terms]) => terms.includes(term))?.[0] ?? null;
}

// Queue every stored website check that did not end with an e-mail, once per logic version.
export function enqueueMisses(db, version = recheckVersion) {
  if ((readProjectSetting(db, 'web_recheck_version', 0) || 0) >= version) return 0;
  const cityCountry = db.prepare('select country from municipalities where name=? order by active desc limit 1');
  const rows = db.prepare(`select w.rowid id, w.project, w.host, w.term, w.city, w.outcome, s.url, r.input from web_checks w
      left join web_check_sources s on s.check_id=w.rowid left join web_check_replays r on r.check_id=w.rowid
      where w.outcome<>'email' order by w.at desc, w.rowid desc`).all();
  const succeeded = new Set(db.prepare("select distinct project||'|'||host k from web_checks where outcome='email'").all().map(r => r.k));
  const add = db.prepare(`insert or ignore into web_recheck(project,key,host,url,input,old_outcome,queued) values(?,?,?,?,?,?,?)`);
  let queued = 0;
  db.exec('begin immediate');
  try {
    for (const row of rows) {
      if (succeeded.has(row.project + '|' + row.host)) continue;
      let input = row.input ? JSON.parse(row.input) : null;
      if (!input) {
        // Older checks kept only the host, term and city: rebuild the original search context.
        const kind = row.project === 'atmosferi' ? kindOf(row.term) : null;
        if (!kind) continue;
        const country = cityCountry.get(row.city)?.country || 'DE';
        if (!markets[country]) continue;
        input = { country, type: kind, targetCity: row.city, searchTerm: row.term, title: '', contactPaths: markets[country][4],
          job: true, countryName: markets[country][1], engine: 'recheck' };
      }
      if (input.searchTerm === 'Overture Places' && !input.catalogAddress) continue;
      let url;
      try { url = new URL(row.url || `https://${row.host}/`).href; } catch { continue; }
      const key = [row.project, row.host, input.profile ?? '', input.service ?? ''].join('|');
      queued += Number(add.run(row.project, key, row.host, url, JSON.stringify(input), row.outcome, Date.now()).changes);
    }
    writeProjectSetting(db, 'web_recheck_version', version);
    db.exec('commit');
  } catch (error) { db.exec('rollback'); throw error; }
  return queued;
}

export function recheckStats(db) {
  const stats = {};
  for (const row of db.prepare(`select project, count(*) total, sum(status='done') done, sum(status='running') running,
      sum(outcome='email') emails, sum(outcome='phoneOnly') phones from web_recheck group by project`).all()) stats[row.project] = row;
  return stats;
}

// Check up to `limit` queued websites in parallel. `allowed(project, input)` decides whether the
// project (and its country) is switched on; `deliver(project, leads)` stores what was found.
export async function recheckBatch(db, { allowed, deliver, limit = 6, crawl = findSiteContact, timeout = 120000 } = {}) {
  const candidates = db.prepare(`select * from web_recheck where status='pending' order by ${priority}, id limit 200`).all()
    .filter(row => allowed(row.project, JSON.parse(row.input))).slice(0, limit);
  if (!candidates.length) return 0;
  // No database access while websites load: a blocked write would freeze the requests and time them out.
  const claim = db.prepare("update web_recheck set status='running', attempts=attempts+1 where id=? and status='pending'");
  const jobs = await write(db, () => candidates.filter(row => claim.run(row.id).changes));
  const finish = db.prepare("update web_recheck set status=?, outcome=?, email=?, city=?, finished=? where id=?");
  const results = [];
  const found = { atmosferi: [], zrobee: [] };
  await Promise.all(jobs.map(async row => {
    const input = JSON.parse(row.input);
    const site = { ...input, url: new URL(row.url) };
    let timer;
    try {
      const lead = await Promise.race([
        crawl(site, input.phrases ? { classify: phraseClassifier(input.phrases) } : {}),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeout); }),
      ]);
      const outcome = site.webOutcome || (lead?.email ? 'email' : lead ? 'phoneOnly' : 'noContact');
      if (lead?.email) found[row.project]?.push({ lead, site });
      results.push(['done', outcome, lead?.email?.value ?? null, lead?.city ?? null, Date.now(), row.id]);
    } catch (error) {
      results.push([row.attempts + 1 >= 2 ? 'done' : 'pending', error.message === 'timeout' ? 'timeout' : 'error', null, null, Date.now(), row.id]);
    } finally { clearTimeout(timer); }
  }));
  await write(db, () => { for (const result of results) finish.run(...result); });
  for (const [project, leads] of Object.entries(found)) if (leads.length) await deliver(project, leads);
  return jobs.length;
}
