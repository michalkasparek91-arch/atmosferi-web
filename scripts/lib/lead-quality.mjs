import {readFileSync} from 'node:fs';

// These source types describe a broader business, a venue, or a different service.
// Keep the original place for enrichment. Its mapped trade needs evidence from the provider.
const mapping=JSON.parse(readFileSync(new URL('../zrobee-overture-map.json',import.meta.url),'utf8')).map;
const ambiguous=new Set([
  'swimming_pool','crane_service','business_consulting','3d_printing_service','advertising_agency',
  'storage_facility','well_drilling','auto_upholstery','engineering_service','home_inspector',
  'event_or_party_service','event_photography_service','party_and_event_planning','home_window_tinting',
  'internet_marketing_service','media_agency','recycling_center','builder','building_contractor',
  'building_or_construction_service','contractor','design_service','property_management','packing_service',
  'dance_studio','laser_hair_removal','animal_or_pet_service','automation_service','occupational_therapy',
]);
const quoted=s=>"'"+s.replaceAll("'","''")+"'";
const rules=[...ambiguous].map(k=>'when '+quoted(k)+' then service<>'+quoted(mapping[k])).join(' ');
export const ambiguousCategories=[...ambiguous].map(quoted).join(',');
export const needsTradeEvidence=row=>ambiguous.has(row.category) && mapping[row.category]===row.service;
export const qualifiedTrade=`(web_status is not 'identity' and (case category ${rules} else 1 end or instr(web_services,'"'||service||'"')>0))`;
export const qualifiedPlaces=`(select * from places where ${qualifiedTrade})`;
const evidencePhrases={
  swimming_pool:['poolbau','schwimmbadbau','poolwartung','pool installation','stavba bazénů','servis bazénů'],
  crane_service:['gerüstbau','gerüstverleih','scaffolding hire','pronájem lešení'],
  business_consulting:['sanierungsförderung','förderberatung für sanierung','nová zelená úsporám'],
  '3d_printing_service':['visitenkarten drucken','flyerdruck','tisk vizitek','business card printing'],
  advertising_agency:['logodesign','logo-design','logo design','corporate identity','tvorba loga'],
  storage_facility:['umzugsservice','umzugsunternehmen','moving services','stěhovací služby'],
  well_drilling:['bewässerungssysteme','irrigation installation','zavlažovací systémy'],
  auto_upholstery:['fahrzeug innenreinigung','polsterreinigung','čištění interiéru'],
};
const fold=v=>String(v||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
export function confirmedTrade(row,offer,category){
  if(!needsTradeEvidence(row) || !offer)return false;
  const text=fold(offer);
  return [...(evidencePhrases[row.category]||[]),...(category?.phrases||[]),...Object.values(category?.labels||{})]
    .some(term=>term?.length>=5 && text.includes(fold(term)));
}

const directoryDomains=['najdemeto.cz'];
export const directoryHost=host=>directoryDomains.some(d=>host===d || host.endsWith('.'+d));
export const qualifiedSearch=`(select rowid as rowid,* from scraper_results where ${directoryDomains.map(d=>"host<>"+quoted(d)+" and host not like "+quoted('%.'+d)).join(' and ')})`;

export function dialKey(value,country){
    const prefix={CZ:'420',SK:'421',DE:'49',AT:'43',RS:'381',SE:'46',NO:'47',HU:'36'}[country];
    if(!value)return '';
    const raw=String(value).trim(),digits=raw.replace(/\D/g,'');
    if(digits.length<7)return '';
    if(raw.startsWith('+'))return digits;
    if(digits.startsWith('00'))return digits.slice(2);
    return prefix?prefix+digits.replace(/^0/,''):digits;
}
export function markSharedPhones(rows,country){
  const owners=new Map();
  for(const row of rows){
    const number=dialKey(row.phone,country);
    if(!number || !row.host)continue;
    if(!owners.has(number))owners.set(number,new Set());
    owners.get(number).add(row.host);
  }
  return rows.map(row=>({...row,sharedPhone:(owners.get(dialKey(row.phone,country))?.size||0)>1}));
}

