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
export function geoAggregate(db, country, categories) {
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
  for (const r of db.prepare(`select service, ${cell('lat', 'lon')} c, count(*) n, sum(admin_lead is null) d from places
      where country=? and lat is not null and ${inside('lat', 'lon')} group by service, c`).iterate(country)) {
    placeActivity.set(r.c, (placeActivity.get(r.c) || 0) + r.n);
    if (!r.d) continue;
    bump(services, r.service, r.c, 0, r.d);
    if (groupOf.has(r.service)) bump(groups, groupOf.get(r.service), r.c, 0, r.d);
    const v = all.get(r.c) || [0, 0]; v[0] += r.d; all.set(r.c, v);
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
