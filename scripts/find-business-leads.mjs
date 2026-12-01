import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { availableParallelism, freemem } from 'node:os';
import { bingWebPage, findSiteContact, hostKey, seznamNextPage, seznamResults, websiteUrl } from './lib/business-lead-web.mjs';
import { backgroundSearchBudget, drainDirectQueue, openBackgroundRun } from './lib/de-agency-background.mjs';
import { control, openPlan, recordCollector } from './lib/de-agency-plan.mjs';
import { openAdminImporter } from './lib/business-lead-admin.mjs';
import { hasPairedDevice } from './lib/pc-lead-import.mjs';
import { overtureJob } from './lib/overture-agencies.mjs';
import { leadKinds as types, termsByKind } from './lib/business-lead-taxonomy.mjs';

import { markets } from './lib/business-lead-markets.mjs';

const help = `Atmosferi | Vyhledávání firemních kontaktů

node scripts/find-business-leads.mjs [volby]

  --countries CZ,SK        Země (výchozí CZ). Dostupné: ${Object.keys(markets).join(', ')}
  --cities Praha,Brno       Vlastní města, vždy pro jednu zemi
  --types marketing,architect,developer
  --term Innenarchitektur   Konkrétní německý výraz pro jeden obor
  --pages 1                 Stránky na dotaz (1–5)
  --limit 50                Nejvýše tolik různých webů za běh (1–1000)
  --engine auto             Bing se zálohou, případně seznam, bing nebo serper
  --write-admin             Uložit do Agentury · akvizice → K prověření
  --background-de-agencies  Další dávka německých marketingových agentur pro plánovač
  --help                    Zobrazit nápovědu

CSV se ukládá do artifacts/private/lead-finder/.
Přímý zápis vyžaduje LEAD_ADMIN_EMAIL + LEAD_ADMIN_PASSWORD nebo LEAD_ADMIN_ACCESS_TOKEN.
`;

function list(value, normalize = (value) => value) {
  return [...new Set(value.split(',').map((item) => normalize(item.trim())).filter(Boolean))];
}

function candidateWebsite(value) {
  const url = websiteUrl(value);
  return url && !/\.(?:pdf|docx?|xlsx?|jpe?g|png|zip)$/i.test(url.pathname) ? url : null;
}

function integer(value, name, max) {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new Error(`${name} musí být číslo od 1 do ${max}.`);
  return Number(value);
}

export async function search(query, country, language, engine, cursor, { widen = false }) {
  if (engine === 'seznam') {
    const url = new URL(cursor ?? 'https://search.seznam.cz/');
    if (!cursor) url.search = new URLSearchParams({ q: query, count: '20' });
    if (url.origin !== 'https://search.seznam.cz' || url.pathname !== '/' || url.username || url.password || url.searchParams.get('q') !== query) {
      throw new Error('Neplatný odkaz na stránku Seznamu.');
    }
    const offset = Number(url.searchParams.get('from'));
    // At an odd ten-result offset Seznam rounds the next twenty-result link up, skipping ten positions.
    if (widen && offset > 0 && offset % 20 === 0 && url.searchParams.get('count') === '10') {
      url.searchParams.set('count', '20');
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`Seznam HTTP ${response.status}`);
    const current = new URL(response.url);
    if (current.origin !== url.origin || current.pathname !== url.pathname || current.searchParams.get('q') !== query) {
      throw new Error('Seznam přesměroval dotaz na jinou stránku.');
    }
    const html = await response.text();
    const results = seznamResults(html);
    if (!results.length && /<title[^>]*>[^<]*(?:ochrana vyhledávání|ověření|captcha)/i.test(html)) {
      throw new Error('Seznam HTTP 429 (ověření přístupu)');
    }
    const nextCursor = seznamNextPage(html, current);
    const returnedOffset = Number(current.searchParams.get('from'));
    if (returnedOffset !== offset) {
      // At the 500-result boundary Seznam may redirect its own next link back to page one.
      if (offset >= 500 && returnedOffset === 0 && results.length && nextCursor &&
          Number(new URL(nextCursor).searchParams.get('from')) <= 20) {
        return { results: [], nextCursor: null, sourceLimit: true };
      }
      throw new Error('Seznam přesměroval dotaz na jinou stránku.');
    }
    return { results, nextCursor };
  }
  const page = Number(cursor ?? 1);
  if (engine === 'serper') {
    const response = await fetch('https://google.serper.dev/search', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'X-API-KEY': process.env.SERPER_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: query, gl: country.toLowerCase(), hl: language, page, num: 10 }),
    });
    if (!response.ok) throw new Error(`Serper HTTP ${response.status}`);
    const { organic = [] } = await response.json();
    return { results: organic.map(({ title, link, snippet }) => ({ title, url: link, snippet })),
      nextCursor: organic.length ? String(page + 1) : null };
  }
  const url = new URL('https://www.bing.com/search');
  url.search = new URLSearchParams({ q: query, cc: country.toLowerCase(), setlang: language });
  if (cursor) {
    const first = String(cursor).startsWith('first:') ? Number(cursor.slice(6)) : (page - 1) * 10 + 1;
    if (!Number.isSafeInteger(first) || first < 1) throw new Error('Neplatná pozice Bingu.');
    url.searchParams.set('first', String(first));
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Bing HTTP ${response.status}`);
  return bingWebPage(await response.text(), url);
}

export function crawlCapacity(cores = availableParallelism(), freeBytes = freemem()) {
  const memorySlots = Math.floor((freeBytes / 1048576 - 384) / 40);
  return Math.max(2, Math.min(32, cores * 6, memorySlots));
}

let bingRetryAt = 0;
const emptyBingPages=new Map();
async function searchForCollector(query, position, auto, options) {
  const firstBing = auto && query.engine === 'bing' && !position.cursor;
  const request = () => search(query.query, query.country, query.language, query.engine, position.cursor, options);
  if (!firstBing) return request();
  let fallbackReason='Bing · čekání po předchozí chybě';
  const market=emptyBingPages.get(query.country);
  if(market?.until>Date.now())fallbackReason='Bing · pauza po třech prázdných dotazech v zemi';
  else if (Date.now() >= bingRetryAt) {
    try {
      const page = await request();
      if (page.results.some(result => candidateWebsite(result.url))){
        emptyBingPages.delete(query.country);
        return page;
      }
      const count=(market?.count||0)+1;
      emptyBingPages.set(query.country,count>=3?{count:0,until:Date.now()+5*60000}:{count,until:0});
      fallbackReason=page.results.length?'Bing · výsledky bez použitelného webu':'Bing · prázdná stránka výsledků';
      console.log('Bing · bez použitelných webů pro ' + query.query);
    } catch (error) {
      bingRetryAt = Date.now() + 5 * 60000;
      fallbackReason='Bing · '+error.message;
      console.warn('Bing · další pokus za pět minut:', error.message);
    }
  }
  query.engine = process.env.SERPER_API_KEY ? 'serper' : 'seznam';
  if(query.job) query.job.fallbackReason=fallbackReason;
  console.log('Záložní zdroj: ' + query.engine + ' · ' + query.query);
  return request();
}

function sourceId(lead) {
  const host = hostKey(new URL(lead.website));
  return `pc-lead:${createHash('sha256').update(host).digest('hex').slice(0, 32)}`;
}

function notes(lead) {
  return [lead.phone && `Telefon: ${lead.phone.value}`, `Obor: ${types[lead.type]}`,
    lead.category?.specialties.length && `Specializace: ${lead.category.specialties.join(', ')}`,
    lead.category?.term && `Hledaný výraz: ${lead.category.term}`,
    lead.category?.needsReview && (lead.categoryFromMap?'Zařazení: Obor podle mapy, k ověření':'Zařazení: Specializace k ověření'),
    `Cílová země: ${lead.countryName} (${lead.country})`,
    !lead.city && `Hledáno pro město: ${lead.targetCity}`,
    lead.foundFor && `Sídlo mimo hledané město · nalezeno při hledání pro: ${lead.foundFor}`,
    lead.email && `Zdroj e-mailu: ${lead.email.source}`,
    lead.phone && `Zdroj telefonu: ${lead.phone.source}`,
    lead.mapSource && lead.mapCard.category && `Kategorie na mapě: ${lead.mapCard.category}`,
    lead.mapSource && lead.mapCard.address && `Adresa na mapě: ${lead.mapCard.address}`,
    lead.description && `Popis firmy: ${lead.description}`,
    lead.description && lead.descriptionSource && `Zdroj popisu: ${lead.descriptionSource}`,
    lead.mapSource && `Karta firmy: ${lead.mapSource}`,
    lead.placeId && (!/^(?:osm|bing):/.test(lead.placeId) ? `Overture Maps Places ${lead.release}, GERS ${lead.placeId} (${lead.datasets}).`
      : `Katalog: ${lead.datasets} (${lead.placeId}).`),
  ].filter(Boolean).join('\n');
}

// The admin import accepts only these engines; a re-check keeps the search it came from.
export const adminEngines = ['overture', 'seznam', 'bing', 'serper'];
export function adminEngine(engine) {
  return adminEngines.includes(engine) ? engine : 'seznam';
}
export function adminRow(lead, engine) {
  return {
    source_id: sourceId(lead), company_name: lead.company, email: lead.email.value, website: lead.website,
    city: lead.city || null, source_name: `pc-lead-finder:${adminEngine(lead.engine || engine)}`, notes: notes(lead),
  };
}

export function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^[\s\uFEFF]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

async function saveCsv(leads, engine) {
  const folder = fileURLToPath(new URL('../artifacts/private/lead-finder/', import.meta.url));
  await mkdir(folder, { recursive: true });
  const output = join(folder, `leads-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.csv`);
  const rows = [
    ['id', 'firma', 'email', 'telefon', 'web', 'mesto', 'zeme', 'obor', 'specializace', 'hledany_vyraz', 'zdroj', 'zdroj_emailu', 'zdroj_telefonu', 'kontaktovat_poznamka'],
    ...leads.map((lead) => [sourceId(lead), lead.company, lead.email?.value, lead.phone?.value, lead.website,
      lead.city, lead.country, types[lead.type], lead.category?.specialties.join(', '), lead.category?.term,
      `pc-lead-finder:${lead.engine || engine}`, lead.email?.source, lead.phone?.source, notes(lead)]),
  ];
  await writeFile(output, '\uFEFF' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n') + '\r\n', { flag: 'wx' });
  return output;
}

export async function saveToAdmin(leads, engine) {
  const insert = await openAdminImporter();
  return insert(leads.filter((lead) => lead.email).map((lead) => adminRow(lead, engine)));
}

async function main() {
  const { values } = parseArgs({ options: {
    countries: { type: 'string', default: 'CZ' }, cities: { type: 'string' },
    types: { type: 'string', default: Object.keys(types).join(',') },
    pages: { type: 'string', default: '1' }, limit: { type: 'string', default: '50' },
    engine: { type: 'string', default: 'auto' }, 'write-admin': { type: 'boolean' }, help: { type: 'boolean' },
    'background-de-agencies': { type: 'boolean' },
    continuous: { type: 'boolean' },
    term: { type: 'string' },
  } });
  if (values.help) { console.log(help); return; }
  if (!values['background-de-agencies']) return collect(values);
  if (!values.continuous) return backgroundBatch(values);
  const db = openPlan();
  try { await runContinuous(db, () => backgroundBatch(values)); }
  finally { db.close(); }
}

export async function runContinuous(db, batch) {
  // Give Windows a clean restart point before the scheduled task's time limit.
  const deadline = Date.now() + 25 * 60000;
  const heartbeat = setInterval(() => {
    try { recordCollector(db, 'working'); }
    catch (error) { console.warn('Stav sběru:', error.message); }
  }, 10000);
  try {
    while (!control(db).paused && Date.now() < deadline) {
      recordCollector(db, 'working');
      if (!await batch()) break;
    }
    recordCollector(db, control(db).paused ? 'paused' : 'waiting');
  } catch (error) {
    recordCollector(db, 'error');
    throw error;
  } finally { clearInterval(heartbeat); }
}

async function backgroundBatch(values) {
  let claimed = false;
  const catalogDeadline = Date.now() + 7 * 60_000;
  try { await importAfterCollection(); } catch (error) { console.warn('Import před sběrem:', error.message); }
  const runCatalog = async () => {
    const limit = 40;
    const background = await openBackgroundRun(limit, { catalogOnly: true, catalogSiteLimit: limit });
    if (background.waiting) return false;
    claimed = true;
    const batch = await collect({ ...values, countries: background.jobs[0].country, cities: undefined, limit: String(limit) }, background);
    return !batch.unresolvedError && batch.requests > 0;
  };
  // Reserve a catalogue batch before searches consume the shared time budget.
  const catalogReady = await runCatalog();
  let remainingSearches = backgroundSearchBudget;
  let remainingSites = 120;
  while (remainingSearches > 0 && remainingSites >= 20) {
    const available = Math.min(remainingSearches, Math.floor(remainingSites / 20));
    const background = await openBackgroundRun(available);
    if (background.waiting) break;
    claimed = true;
    const batch = await collect({ ...values, countries: background.jobs[0].country, cities: undefined, limit: String(remainingSites) }, background);
    remainingSearches -= batch.requests;
    remainingSites -= batch.sites;
    if (batch.unresolvedError || !batch.requests) break;
  }
  // Use spare time only for indexed places in enabled municipalities. Claim again
  // between chunks so pause, country changes and saved cursors take effect.
  while (catalogReady && Date.now() < catalogDeadline && await runCatalog()) {
    // Reclaim between chunks so country changes and pause take effect.
  }
  await importAfterCollection();
  return claimed;
}

export async function collect(values, background = null, crawlSite = findSiteContact) {
  const countries = list(values.countries, (value) => value.toUpperCase());
  const selectedTypes = list(values.types, (value) => value.toLowerCase());
  const cities = values.cities === undefined ? null : list(values.cities);
  const auto = values.engine === 'auto';
  const engine = auto ? 'bing' : values.engine;
  const pages = background?.searchBudget ?? integer(values.pages, '--pages', 5);
  const limit = integer(values.limit, '--limit', 1000);
  if (!countries.length || countries.some((country) => !Object.hasOwn(markets, country))) throw new Error('Neznámá země. Použijte --help.');
  if (!selectedTypes.length || selectedTypes.some((type) => !Object.hasOwn(types, type))) throw new Error('Neznámý obor. Použijte --help.');
  if (values.term && (background || countries.join() !== 'DE' || selectedTypes.length !== 1 ||
      !termsByKind[selectedTypes[0]].includes(values.term))) throw new Error('--term vyžaduje Německo a výraz z vybraného oboru.');
  if (cities && (!cities.length || countries.length !== 1)) throw new Error('--cities vyžaduje jedno nebo více měst v jediné zemi.');
  if (!['seznam', 'bing', 'serper'].includes(engine)) throw new Error('--engine musí být auto, seznam, bing nebo serper.');
  if (engine === 'serper' && !process.env.SERPER_API_KEY) throw new Error('Pro Serper nastavte SERPER_API_KEY.');

  const queries = background ? background.jobs.map((job) => {
    const country = job.country || 'DE';
    const [language, countryName, , , contactPaths] = markets[country];
    const locality = job.ambiguous && job.district && job.district !== job.name ? [job.name, job.district] : [job.name];
    const searchLocation = locality.map((name) => `"${name.replaceAll('"', '')}"`).join(' ');
    return {
      country, countryName, language, targetCity: job.name, type: job.kind,
      contactPaths, job, searchTerm: job.term, query: `${job.term} ${searchLocation}`,
      engine: job.term === overtureJob ? 'overture' : auto && job.previous_cursor ? job.previous_engine : engine,
    };
  }) : countries.flatMap((country) => {
    const [language, countryName, defaultCities, terms, contactPaths] = markets[country];
    return (cities || defaultCities).flatMap((city) => selectedTypes.map((type) => ({
      country, countryName, language, targetCity: city, type, contactPaths, engine,
      searchTerm: values.term || terms[Object.keys(types).indexOf(type)],
      query: `${values.term || terms[Object.keys(types).indexOf(type)]} ${city}`,
    })));
  });
  const searchResults = queries.map(() => []);
  const positions = queries.map(({ job, query, engine: source = engine }) => {
    let cursor = job?.previous_engine === source ? job.previous_cursor : null;
    if (cursor && source === 'seznam' && new URL(cursor).searchParams.get('q') !== query) cursor = null;
    const seen = cursor ? JSON.parse(job.previous_hosts) : [];
    return { cursor, number: cursor ? job.previous_pages + 1 : 1,
      hosts: new Set(seen.hosts ?? seen), signatures: new Set(seen.signatures ?? []) };
  });
  const exhausted = new Set();
  const retried = new Set();
  console.log(`Zdroje: ${[...new Set(queries.map(query => query.engine || engine))].join(', ')}.`);
  const started = performance.now();
  let requests = 0;
  let failures = 0;
  searches: for (let page = 1; page <= pages && exhausted.size < queries.length; page++) {
    for (const [index, query] of queries.entries()) {
      if (exhausted.has(index)) continue;
      if (background && requests >= background.searchBudget) break searches;
      requests++;
      const position = positions[index];
      const source = query.engine || engine;
      try {
        const { results, nextCursor, sourceLimit } = source === 'overture'
          ? background.overturePage(query.job, position.cursor, query.job.catalogPageSize)
          : await searchForCollector(query, position, auto, {
            pageable: Boolean(background) || pages > 1, widen: Boolean(background),
          });
        if (query.job && !position.cursor) {
          query.job.fetched = 0;
          query.job.contacts = 0;
        }
        const previous = position.hosts.size;
        for (const result of results) {
          const url = candidateWebsite(result.url);
          if (!url) continue;
          const host = hostKey(url);
          if (position.hosts.has(host)) continue;
          position.hosts.add(host);
          searchResults[index].push({ ...result, url });
        }
        const count = position.hosts.size - previous;
        let continuation = nextCursor;
        let repeatedPage = false;
        if (query.engine === 'bing' && results.length) {
          const urls = results.map(result => result.url).sort();
          const signature = createHash('sha256').update(JSON.stringify(urls)).digest('hex');
          repeatedPage = position.signatures.has(signature);
          if (repeatedPage) continuation = null;
          position.signatures.add(signature);
        }
        if (query.engine === 'serper' && (!count || position.number >= 100)) continuation = null;
        if (query.job) {
          query.job.matches = position.hosts;
          if (query.engine === 'bing') query.job.signatures = position.signatures;
          query.job.paging = { engine: query.engine, cursor: continuation, number: sourceLimit ? position.number - 1 : position.number };
          query.job.error = null;
        }
        if (sourceLimit) console.log(`[${query.country}] ${query.query} · limit zdroje: Seznam vrátil první stránku.`);
        else if (repeatedPage) console.log(`[${query.country}] ${query.query} · Bing zopakoval již zpracovanou stránku.`);
        else console.log(`[${query.country}] ${query.query} · strana ${position.number}: ${count} nových webů${continuation ? ' · další strana' : ' · konec výsledků'}`);
        if (!continuation) exhausted.add(index);
        position.cursor = continuation;
        position.number++;
      } catch (error) {
        failures++;
        if (query.job) {
          query.job.error = error.message;
          query.job.attemptedEngine = query.engine;
        }
        if (background && error.name === 'TimeoutError' && !retried.has(index) && requests < background.searchBudget) {
          retried.add(index);
        } else exhausted.add(index);
        console.warn(`[${query.country}] ${query.query} · strana ${position.number}: ${error.message}`);
        if (/HTTP (403|429)\b/.test(error.message)) {
          for (const remaining of background?.jobs ?? []) {
            if (!remaining.paging) remaining.error ||= 'Vyhledávač omezil požadavky.';
          }
          break searches;
        }
      }
      if (source !== 'overture') await sleep(400);
    }
  }
  const candidates = new Map();
  function addCandidate(query, result) {
    const url = result.url;
    const host = hostKey(url);
    if (background?.visited(query.job, host)) return;
    const key = background ? `${query.job.ags}:${query.type}:${host}` : host;
    if (!candidates.has(key)) candidates.set(key, {
      ...query, ...result, url, searchTerm: result.searchTerm || query.searchTerm, title: result.title || '', snippet: result.snippet || '',
    });
  }
  const resultCount = Math.max(...searchResults.map((results) => results.length));
  for (let index = 0; index < resultCount && candidates.size < limit; index++) {
    for (const [queryIndex, results] of searchResults.entries()) {
      const result = results[index];
      if (!result) continue;
      addCandidate(queries[queryIndex], result);
      if (candidates.size >= limit) break;
    }
  }
  for (const catalog of queries.filter(query => query.engine === 'overture')) {
    if (!catalog.job.paging?.cursor || catalog.job.error || candidates.size >= limit) continue;
    if (!catalog.job.catalogPageSize && background.jobs.some(job => job.error)) continue;
    const { job } = catalog;
    const before = candidates.size;
    try {
      while (job.paging.cursor && candidates.size < limit) {
        const size = Math.min(20, limit - candidates.size);
        const page = background.overturePage(job, job.paging.cursor, size);
        for (const result of page.results) {
          const url = candidateWebsite(result.url);
          if (!url) continue;
          const host = hostKey(url);
          if (job.matches.has(host)) continue;
          job.matches.add(host);
          addCandidate(catalog, { ...result, url });
        }
        job.paging.cursor = page.nextCursor;
        job.paging.number++;
      }
    } catch (error) {
      job.error = error.message;
      console.warn(`Overture Places · ${job.error}`);
    }
    console.log(`Overture Places · doplněno ${candidates.size - before} webů z místního katalogu k původním ${before}.`);
  }
  if (!background && !candidates.size) throw new Error('Vyhledávání nevrátilo použitelné weby.');
  const workers = Math.min(background ? crawlCapacity() : 4, candidates.size);
  const crawlStarted = performance.now();
  console.log(`Kontroluji ${candidates.size} nalezených webů · ${workers} souběžně · vyhledávání ${Math.round((crawlStarted-started)/1000)} s.`);
  const leads = new Map();
  const emails = new Set();
  const sites = [...candidates.values()];
  const inFlight = new Map();
  let next = 0;
  let reusedPages = 0;
  async function crawl() {
    while (next < sites.length) {
      const site = sites[next++];
      const host = hostKey(site.url);
      const pending = (inFlight.get(host) ?? Promise.resolve()).then(() => crawlSite(site,{cache:background?.pageCache}));
      inFlight.set(host, pending);
      const lead = await pending;
      reusedPages += site.reusedPages || 0;
      if (inFlight.get(host) === pending) inFlight.delete(host);
      background?.visit(site.job, host, lead, site.webOutcome, site.webEmailFound, site.url.href,site);
      if (!lead) continue;
      const id = sourceId(lead);
      if (lead.email && emails.has(lead.email.value)) continue;
      if (leads.has(id) && leads.get(id).email) continue;
      if (lead.email) emails.add(lead.email.value);
      leads.set(id, lead);
    }
  }
  await Promise.all(Array.from({ length: workers }, crawl));
  const webMs=Math.round(performance.now()-crawlStarted);
  console.log(`Kontroly webů dokončeny za ${Math.round(webMs/1000)} s. · stránek z mezipaměti: ${reusedPages}.`);
  const contacts = [...leads.values()];
  const output = (!background || contacts.length) ? await saveCsv(contacts, engine) : null;
  const withEmail = contacts.filter((lead) => lead.email).length;
  const withPhone = contacts.filter((lead) => lead.phone).length;
  if (output) console.log(`CSV: ${output}`);
  console.log(`Kontaktů: ${contacts.length}, s e-mailem: ${withEmail}, s telefonem: ${withPhone}.`);
  if (failures) console.warn(`Selhalo ${failures} z ${requests} požadavků na vyhledávač.`);
  if (background) {
    const eligible=contacts.filter(lead=>lead.email);
    await background.save(eligible.map(lead=>adminRow(lead,engine)),
      {sites:sites.length, searchMs:Math.round(crawlStarted-started), webMs, reusedPages},eligible.map(lead=>lead.job));
  }
  if (values['write-admin'] && withEmail) {
    const inserted = await saveToAdmin(contacts, engine);
    console.log(`Agentury · akvizice → K prověření: ${inserted} nových kontaktů, ${withEmail - inserted} duplicit.`);
  }
  return { requests, sites: sites.length, unresolvedError: Boolean(background?.jobs.some((job) => job.error)) };
}

async function importAfterCollection() {
  if (process.env.LEAD_ADMIN_DIRECT === '0' || (process.env.LEAD_ADMIN_DIRECT !== '1' && !hasPairedDevice())) return;
  const { batches, received, inserted } = await drainDirectQueue();
  console.log(`Přímý import do adminu · ${batches} dávek · ${inserted} nových kontaktů z ${received}.`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
