import {qualifiedSearch,markSharedPhones} from './lead-quality.mjs';
import { csvCell } from '../find-business-leads.mjs';

// One CSV per country: everything the project found there, ready to open in Excel or Sheets.
const csv = rows => '﻿' + rows.map(row => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
const statusName = { added: 'Přidáno do adminu', duplicate: 'Už v adminu', partial: 'Částečně přidáno', waiting: 'Čeká na import', sent: 'Odesláno do adminu' };
const kindName = { marketing: 'Marketingová agentura', architect: 'Architektonické studio', developer: 'Realitní developer' };

export function* mapCardsCsv(db,country) {
  yield csv([['Bing ID','Firma','E-mail na kartě','Telefon','Web','Adresa','Kategorie na kartě','Popis na kartě','Šířka','Délka','Otevírací doba','Recenze na kartě']]);
  const page=db.prepare(`select p.id,p.card from bing_map_places p where p.id>? and exists
    (select 1 from bing_map_matches b join municipalities m using(ags) where b.id=p.id and m.country=?)
    order by p.id limit 300`);
  let cursor='';
  for (;;) {
    const rows=page.all(cursor,country);
    if (!rows.length) break;
    for (const {id,card} of rows) {
      const c=JSON.parse(card);
      yield [id,c.name,c.email,c.phone,c.website,c.address,c.category,c.description,c.latitude,c.longitude,c.hours,c.reviews]
        .map(csvCell).join(';')+'\r\n';
    }
    cursor=rows.at(-1).id;
  }
}

export function atmosferiCountryCsv(db, country) {
  const rows = db.prepare(`select l.*, r.inserted, b.n batch_size, f.folder from lead_index l
      join (select batch, count(*) n from lead_index group by batch) b on b.batch=l.batch
      left join lead_index_files f on f.batch=l.batch left join import_receipts r on r.batch=l.batch
      where l.country=? order by l.at desc, l.row`).all(country);
  const status = row => statusName[row.inserted == null ? (row.folder === 'imported' ? 'sent' : 'waiting') :
    row.inserted >= row.batch_size ? 'added' : row.inserted === 0 ? 'duplicate' : 'partial'];
  return csv([
    ['Firma', 'E-mail', 'Telefon', 'Web', 'Město', 'Hledáno pro město', 'Obor', 'Specializace', 'K ověření', 'Zdroj', 'Vyhledávací termín', 'Stav v adminu', 'Zdroj e-mailu', 'Nalezeno'],
    ...rows.map(r => [r.company, r.email, r.phone, r.website, r.city, r.found_for, kindName[r.kind] || '', r.specialty, r.review ? 'ano' : '',
      r.source, r.term, status(r), r.email_source, r.at ? new Date(r.at).toISOString().slice(0, 10) : '']),
  ]);
}

export function zrobeeCountryCsv(db, country, catalog) {
  const byId = new Map((catalog?.categories || []).map(c => [c.id, c]));
  const rows = db.prepare(`select r.*, t.term, p.name profile_name, json_extract(p.config,'$.engine') engine from ${qualifiedSearch} r
      join scraper_profiles p on p.id=r.profile left join scraper_tasks t on t.profile=r.profile and t.service=r.service
      where json_extract(p.config,'$.country')=? and json_extract(p.config,'$.project') is null order by r.service, r.company`).all(country);
  return csv([
    ['ID podkategorie', 'Kategorie', 'Podkategorie', 'Firma', 'E-mail', 'Telefon', 'Web', 'Město', 'Země', 'Profil', 'Vyhledávač', 'Hledaný výraz', 'Zdroj kontaktu','Kontrola kontaktu'],
    ...markSharedPhones(rows,country).map(r => [r.service, byId.get(r.service)?.category, byId.get(r.service)?.name, r.company, r.email, r.phone, r.website, r.city,
      country, r.profile_name, r.engine, r.term, r.evidence,r.sharedPhone?'Sdílený telefon – ověřit firmu':'']),
  ]);
}

// Search results of the Zrobee profiles in a country, in the same columns as the catalogue CSV.
export function zrobeeSearchCsvRows(db, country, catalog, { group } = {}) {
  const byId = new Map((catalog?.categories || []).map(c => [c.id, c]));
  const rows = db.prepare(`select r.*, p.name profile_name, json_extract(p.config,'$.engine') engine from ${qualifiedSearch} r
      join scraper_profiles p on p.id=r.profile where json_extract(p.config,'$.country')=? and json_extract(p.config,'$.project') is null order by r.service, r.company`).all(country);
  return markSharedPhones(rows,country).filter(r => !group || byId.get(r.service)?.category === group).map(r => [r.service, byId.get(r.service)?.category, byId.get(r.service)?.name, '',
    r.company, r.email, r.phone, r.website, r.city, '', '', country, 'Hledání: ' + (r.engine || '') + ' · ' + r.profile_name, r.evidence, '', r.sharedPhone?'Sdílený telefon – ověřit firmu':'']
    .map(csvCell).join(';') + '\r\n').join('');
}
