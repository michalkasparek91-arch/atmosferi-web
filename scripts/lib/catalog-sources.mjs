import { websiteUrl } from './business-lead-web.mjs';
import { cityAliasesByCountry, markets } from './business-lead-markets.mjs';
import { appendCatalogSites } from './overture-agencies.mjs';

// Extra business catalogues next to Overture Places. Their websites are stored per municipality
// in overture_sites, so the collector verifies them with the same catalogue job and contact logic.
const day = 86400000;
const read = (db, key) => { const row = db.prepare('select value from settings where key=?').get(key); return row ? JSON.parse(row.value) : null; };
const save = (db, key, value) => db.prepare('insert or replace into settings values (?,?)').run(key, JSON.stringify(value));

export function initCatalogSources(db) {
  db.exec('create table if not exists catalog_fed(source text not null, id text not null, primary key(source,id))');
}

// ── Bing Maps: business cards the map collector already stored ─────────────────────
// Cards found for a search term in a municipality are queued for that municipality.
export function feedBingMaps(db) {
  initCatalogSources(db);
  const rows = db.prepare(`select m.ags, m.term, p.id, p.card from bing_map_matches m join bing_map_places p on p.id=m.id
      join municipalities c on c.ags=m.ags join plan_terms t on t.country=c.country and t.kind='marketing' and t.term='Overture Places'
      join plan_countries active on active.country=c.country
      where m.kind='marketing' and c.active=1 and c.enabled=1 and not exists (select 1 from catalog_fed f where f.source='bing' and f.id=m.ags||'|'||p.id)
      group by m.ags,p.id`).all();
  const byCity = new Map(), fed = [];
  for (const row of rows) {
    let card;
    try { card = JSON.parse(row.card); } catch { continue; }
    const url = card.website && websiteUrl(/^https?:\/\//i.test(card.website) ? card.website : 'https://' + card.website);
    if (!url) continue;
    fed.push(row.ags + '|' + row.id);
    if (!byCity.has(row.ags)) byCity.set(row.ags, []);
    byCity.get(row.ags).push([row.ags, row.term, url.href, card.name || '', 'bing:' + row.id, 'Bing Maps', null]);
  }
  if (!fed.length) return { added: 0, cards: 0 };
  db.exec('begin immediate');
  try {
    const result = appendCatalogSites(db, byCity);
    const mark = db.prepare("insert or ignore into catalog_fed values ('bing',?)");
    for (const id of fed) mark.run(id);
    db.exec('commit');
    return { ...result, cards: fed.length };
  } catch (error) { db.exec('rollback'); throw error; }
}

// ── OpenStreetMap: offices tagged as advertising / marketing / PR agencies ──────────
const osmTerms = [
  [/^advertising_agency$/, 'Werbeagentur'], [/^marketing$/, 'Marketingagentur'], [/^public_relations$/, 'Kommunikationsagentur'],
];
export function osmQuery(country) {
  return `[out:json][timeout:240];area["ISO3166-1"="${country}"][admin_level=2]->.a;
(nwr["office"~"^(advertising_agency|marketing|public_relations)$"](area.a);
 nwr["office"="company"]["company"~"^(advertising|marketing|advertising_agency|marketing_agency)$"](area.a););
out center tags;`;
}

function municipalityResolver(db, country, boundaries) {
  const key = name => (name ?? '').normalize('NFC').trim().toLowerCase();
  const registry = db.prepare('select name,ags from municipalities where active=1 and country=?').all(country);
  const active = new Set(registry.map(row => row.ags));
  const byName = new Map();
  for (const { name, ags } of registry) { if (!byName.has(key(name))) byName.set(key(name), []); byName.get(key(name)).push(ags); }
  for (const [name, alternatives] of Object.entries(cityAliasesByCountry[country] ?? {})) {
    const ids = byName.get(key(name));
    if (ids?.length === 1) for (const alias of alternatives) if (!byName.has(key(alias))) byName.set(key(alias), ids);
  }
  return (city, lon, lat) => {
    const spatial = boundaries?.locate(lon, lat);
    if (spatial) return active.has(spatial) ? spatial : null;
    const named = byName.get(key(city)) ?? [];
    return named.length === 1 ? named[0] : null;
  };
}

export function osmSites(db, country, elements, boundaries) {
  const locate = municipalityResolver(db, country, boundaries);
  const byCity = new Map(), stats = { elements: elements.length, withWebsite: 0, located: 0 };
  for (const element of elements) {
    const tags = element.tags || {};
    const site = tags.website || tags['contact:website'] || tags.url;
    if (!site) continue;
    stats.withWebsite++;
    const url = websiteUrl(/^https?:\/\//i.test(site) ? site : 'https://' + site);
    if (!url) continue;
    const lat = element.lat ?? element.center?.lat, lon = element.lon ?? element.center?.lon;
    const ags = locate(tags['addr:city'], lon, lat);
    if (!ags) continue;
    stats.located++;
    const office = tags.office === 'company' ? tags.company : tags.office;
    const term = osmTerms.find(([pattern]) => pattern.test(office || ''))?.[1] || 'Marketingagentur';
    if (!byCity.has(ags)) byCity.set(ags, []);
    byCity.get(ags).push([ags, term, url.href, tags.name || '', `osm:${element.type}/${element.id}`, 'OpenStreetMap', null]);
  }
  return { byCity, stats };
}

export async function refreshOsm(db, { countries, boundariesFor, fetcher = fetch, now = Date.now() } = {}) {
  initCatalogSources(db);
  const results = [];
  for (const country of countries) {
    if (!markets[country]) continue;
    const key = 'osm_refresh_' + country;
    const previous = read(db, key);
    if (previous && (previous.status === 'ready' ? previous.at > now - 7 * day : previous.retryAt > now)) continue;
    try {
      const response = await fetcher('https://overpass-api.de/api/interpreter', {
        method: 'POST', signal: AbortSignal.timeout(300000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'AtmosferiLeadFinder/1.0 (+https://www.atmosferi.com/)' },
        body: new URLSearchParams({ data: osmQuery(country) }),
      });
      if (!response.ok) throw new Error('Overpass HTTP ' + response.status);
      const { elements,remark } = await response.json();
      if(remark)throw Error('Neúplná odpověď Overpass: '+remark);
      if (!Array.isArray(elements)) throw new Error('Overpass nevrátil seznam míst.');
      const { byCity, stats } = osmSites(db, country, elements, await boundariesFor(country));
      db.exec('begin immediate');
      let delta;
      try { delta = appendCatalogSites(db, byCity); db.exec('commit'); }
      catch (error) { db.exec('rollback'); throw error; }
      save(db, key, { status: 'ready', at: now, ...stats, added: delta.added });
      results.push({ country, ...stats, ...delta });
    } catch (error) {
      save(db, key, { status: 'error', at: now, retryAt: now + 6 * 3600000, detail: String(error.message).slice(0, 200) });
      results.push({ country, error: error.message });
    }
  }
  return results;
}

// Number of stored catalogue websites per source, for the overview.
export function catalogCounts(db) {
  const counts = { Overture: 0, OpenStreetMap: 0, 'Bing Maps': 0 };
  for (const row of db.prepare(`select case when datasets in ('OpenStreetMap','Bing Maps') then datasets else 'Overture' end source, count(*) n
      from overture_sites where eligible=1 group by 1`).all()) counts[row.source] = (counts[row.source] || 0) + row.n;
  return counts;
}
