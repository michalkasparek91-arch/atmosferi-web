import {readFileSync,writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';

const dir='artifacts/private/lead-finder';
const snapshot=JSON.parse(readFileSync(join(dir,'nrw-osm-pilot.json'),'utf8'));
if(snapshot.remark || !snapshot.elements?.length) throw Error('Neúplný výřez OSM.');
const db=new DatabaseSync(join(dir,'de-agencies/plan.sqlite'),{readOnly:true});
function host(raw){
  try{
    const u=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw);
    return u.hostname.includes('.')?u.hostname.toLowerCase().replace(/^www\./,''):'';
  }catch{return '';}
}
const known=new Set(db.prepare('select distinct url from overture_sites').all().map(r=>host(r.url)));
db.close();
const groups=new Map();
const rows=[['osm','category','city','name','website','in_local_overture','email_on_map']];
for(const {type,id,tags:t} of snapshot.elements){
  const category=t.craft==='plumber'?'Instalatéři':/^architects?$/.test(t.office)?'Architekti':'Marketingové agentury';
  if(!groups.has(category))groups.set(category,{objects:0,withSite:0,domains:new Set(),newDomains:new Set(),withEmail:0});
  const g=groups.get(category), url=t['contact:website'] || t.website || t.url || '', domain=url && host(url);
  const email=t['contact:email'] || t.email || '';
  g.objects++;
  if(email)g.withEmail++;
  if(domain){g.withSite++;g.domains.add(domain);if(!known.has(domain))g.newDomains.add(domain);}
  rows.push([type+'/'+id,category,t['addr:city'] || '',t.name || '',url,domain?String(known.has(domain)):'',email]);
}
const cell=v=>'"'+String(v).replaceAll('"','""')+'"';
writeFileSync(join(dir,'nrw-osm-pilot.csv'),'\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n'));
console.table([...groups].map(([category,g])=>({category,objects:g.objects,withWebsite:g.withSite,domains:g.domains.size,outsideLocalOverture:g.newDomains.size,withEmail:g.withEmail})));
