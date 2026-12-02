import {qualifiedTrade} from './lead-quality.mjs';
// Where in a country the Zrobee contacts are: the country split into squares of roughly 25–35 km,
// per square the businesses already in the admin and those downloaded but not yet in the admin.
//
// "Covered territory" weighs each square by how many businesses it has at all (catalogue places and
// admin contacts): a category with firms only in Vienna covers Vienna's share of Austria's economy,
// not 100 % of Austria just because every subcategory has at least one firm somewhere.
import { readFileSync } from 'node:fs';

const bounds = JSON.parse(readFileSync(new URL('../country-bounds.json', import.meta.url), 'utf8')).bounds;

export function countryGrid(country, target = 28) {
  const b = bounds[country];
  if (!b) return null;
  const [xmin, ymin, xmax, ymax] = b, cos = Math.cos((ymin + ymax) / 2 * Math.PI / 180);
  const km = Math.max((xmax - xmin) * 111.32 * cos, (ymax - ymin) * 110.57) / target;
  const dy = km / 110.57, dx = km / (111.32 * cos);
  return { xmin, ymin, xmax, ymax, dx, dy, cols: Math.ceil((xmax - xmin) / dx), rows: Math.ceil((ymax - ymin) / dy), km: Math.round(km) };
}

const share = (cells, activity, pick) => {
  let all = 0, hit = 0;
  for (const [cell, weight] of activity) { all += weight; if (pick(cells.get(cell))) hit += weight; }
  return all ? Math.round(hit / all * 1000) / 10 : 0;
};
const summary = (cells, activity) => ({
  coverage: share(cells, activity, v => v && (v[0] + v[1]) > 0),
  admin: share(cells, activity, v => v && v[1] > 0),
  cells: [...cells].map(([cell, [down, admin]]) => [cell, down, admin]),
});

// categories: [{id, category}] from the Zrobee taxonomy. Returns the whole picture of one country;
// per-subcategory squares are kept for geoService() so the overview stays small.
// found: firms from search and gap search [{service, city, n}] — they have a town, not a point: they count
// in the square of that town's centre (the average position of the catalogue's businesses there).
export function geoAggregate(db, country, categories, found = []) {
  const g = countryGrid(country);
  if (!g) return null;
  const cell = (lat, lon) => `cast((${lat}-${g.ymin})/${g.dy} as integer)*${g.cols}+cast((${lon}-${g.xmin})/${g.dx} as integer)`;
  const inside = (lat, lon) => `${lat} between ${g.ymin} and ${g.ymax} and ${lon} between ${g.xmin} and ${g.xmax}`;
  const groupOf = new Map(categories.map(c => [c.id, c.category]));
  const activity = new Map(), all = new Map(), groups = new Map(), services = new Map();
  const bump = (map, key, c, i, n) => {
    let m = map.get(key); if (!m) map.set(key, m = new Map());
    const v = m.get(c) || [0, 0]; v[i] += n; m.set(c, v);
  };
  // Downloaded businesses not yet in the admin (one subcategory each), and every place as activity.
  const placeActivity = new Map();
  for (const r of db.prepare(`select service, ${cell('lat', 'lon')} c, count(*) n, sum(case when admin_lead is null and ${qualifiedTrade} then 1 else 0 end) d from places
      where country=? and lat is not null and ${inside('lat', 'lon')} group by service, c`).iterate(country)) {
    placeActivity.set(r.c, (placeActivity.get(r.c) || 0) + r.n);
    if (!r.d) continue;
    bump(services, r.service, r.c, 0, r.d);
    if (groupOf.has(r.service)) bump(groups, groupOf.get(r.service), r.c, 0, r.d);
    const v = all.get(r.c) || [0, 0]; v[0] += r.d; all.set(r.c, v);
  }
  if (found.length) {
    const centre = new Map(db.prepare(`select lower(trim(city)) city, ${cell('avg(lat)', 'avg(lon)')} c from places where country=? and lat is not null
        and trim(coalesce(city,''))<>'' group by lower(trim(city)) having count(*)>=3`).all(country).map(r => [r.city, r.c]));
    for (const { service, city, n } of found) {
      const c = centre.get(String(city || '').trim().toLowerCase());
      if (c == null || c < 0 || c >= g.cols * g.rows) continue;
      bump(services, service, c, 0, n);
      if (groupOf.has(service)) bump(groups, groupOf.get(service), c, 0, n);
      const v = all.get(c) || [0, 0]; v[0] += n; all.set(c, v);
    }
  }
  // Admin contacts by their own coordinates; one contact may sit in several subcategories.
  const adminActivity = new Map();
  for (const r of db.prepare(`select ${cell('lat', 'lon')} c, count(*) n from admin_leads where country=? and lat is not null and ${inside('lat', 'lon')} group by c`).iterate(country)) {
    adminActivity.set(r.c, r.n);
    const v = all.get(r.c) || [0, 0]; v[1] += r.n; all.set(r.c, v);
  }
  const perGroup = new Map();
  for (const r of db.prepare(`select l.lead_id, ${cell('l.lat', 'l.lon')} c, j.value service from admin_leads l, json_each(l.subs) j
      where l.country=? and l.lat is not null and ${inside('l.lat', 'l.lon')}`).iterate(country)) {
    bump(services, r.service, r.c, 1, 1);
    const group = groupOf.get(r.service);
    if (!group) continue;
    const key = group + '\u0000' + r.lead_id;
    if (perGroup.has(key)) continue;            // count a contact once per category
    perGroup.set(key, true);
    bump(groups, group, r.c, 1, 1);
  }
  // A square's weight: how many businesses it has, whichever source knows more of them.
  for (const c of new Set([...placeActivity.keys(), ...adminActivity.keys()])) activity.set(c, Math.max(placeActivity.get(c) || 0, adminActivity.get(c) || 0));
  const out = {
    country, grid: { cols: g.cols, rows: g.rows, km: g.km }, activity: [...activity], all: summary(all, activity),
    groups: Object.fromEntries([...groups].map(([name, cells]) => [name, summary(cells, activity)])),
    services: Object.fromEntries([...services].map(([id, cells]) => [id, { coverage: share(cells, activity, v => v && v[0] + v[1] > 0), admin: share(cells, activity, v => v && v[1] > 0) }])),
  };
  return { out, services, activity };
}

export function geoService(aggregate, service) {
  const cells = aggregate.services.get(service) || new Map();
  return summary(cells, aggregate.activity);
}

// Where to search next: for every subcategory covering less than `threshold` % of the territory, the
// busiest squares that still have no firm of it, named by the town most of the square's businesses are in.
// Returns [{city, services:[id…]}], busiest towns first. Needs the catalogue (town names come from places).
// Catalogue spellings vary (WIEN / Wien): capitalised names for the search.
const tidy = c => c === c.toUpperCase() ? c.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : c;
export function geoGapPlan(db, aggregate, categories, { threshold = 60, perService = 3 } = {}) {
  const country = aggregate.out.country, g = countryGrid(country);
  const cell = `cast((lat-${g.ymin})/${g.dy} as integer)*${g.cols}+cast((lon-${g.xmin})/${g.dx} as integer)`;
  const town = new Map();
  for (const r of db.prepare(`select ${cell} c, min(trim(city)) city, count(*) n from places where country=? and lat is not null and trim(coalesce(city,''))<>''
      group by c, lower(trim(city)) order by c, n desc`).iterate(country)) if (!town.has(r.c)) town.set(r.c, r.city);
  const busiest = [...aggregate.activity].sort((a, b) => b[1] - a[1]).filter(([c]) => town.has(c));
  const plan = new Map();
  for (const { id } of categories) {
    if ((aggregate.out.services[id]?.coverage ?? 0) >= threshold) continue;
    const have = aggregate.services.get(id) || new Map();
    let picked = 0;
    for (const [c] of busiest) {
      if (picked >= perService) break;
      const v = have.get(c);
      if (v && v[0] + v[1] > 0) continue;
      const city = town.get(c);
      if (!plan.has(city)) plan.set(city, { city, weight: 0, services: new Set() });
      const entry = plan.get(city);
      if (entry.services.has(id)) continue;     // a big town spans several squares: one search per town
      entry.services.add(id); entry.weight += aggregate.activity.get(c) || 0;
      picked++;
    }
  }
  return [...plan.values()].sort((a, b) => b.weight - a.weight).map(({ city, services }) => ({ city: tidy(city), services: [...services] }));
}
