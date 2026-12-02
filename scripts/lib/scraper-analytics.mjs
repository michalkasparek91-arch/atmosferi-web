import {qualifiedSearch} from './lead-quality.mjs';
import { overtureJob } from './de-agency-plan.mjs';
import { leadKinds } from './business-lead-taxonomy.mjs';

const dayOf = field => `date(${field}/1000,'unixepoch','localtime')`;
function dateKey(date) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}

export function scraperAnalytics(db,project,catalog,now=new Date()) {
  const first=new Date(now);
  first.setHours(0,0,0,0);
  first.setDate(first.getDate()-29);
  const days=[];
  for(const d=new Date(first);d<=now;d.setDate(d.getDate()+1)) days.push({day:dateKey(d)});
  function series(key,rows,from) {
    const values=new Map(rows.map(r=>[r.day,r.n]));
    const start=from==null?null:dateKey(new Date(from));
    for(const d of days) d[key]=values.get(d.day) ?? (start && d.day>=start?0:null);
  }
  const since=first.getTime();
  if(project==='atmosferi') {
    const sinceRun=db.prepare('select min(finished) t from run_history').get().t;
    const rows=db.prepare(`select ${dayOf('finished')} day,sum(fetched) checks,sum(contacts) contacts from run_history where finished>=? group by day`).all(since);
    for(const key of ['checks','contacts']) series(key,rows.map(r=>({day:r.day,n:r[key]})),sinceRun);
    const receipts=db.prepare(`select ${dayOf('confirmed')} day,sum(inserted) n from import_receipts where confirmed>=? group by day`).all(since);
    const importStart=db.prepare("select cast(value as integer) t from settings where key='import_metrics_since'").get()?.t;
    series('imports',receipts,importStart);
    const groups=db.prepare(`select h.kind,case when h.term=? then 'Overture Places' when h.engine='bing' then 'Bing'
      when h.engine='seznam' then 'Seznam' when h.engine='serper' then 'Serper' else 'Vyhledávače' end source,
      m.name city,m.country,h.ags,sum(h.contacts) n from run_history h left join municipalities m using(ags)
      where h.contacts>0 group by h.kind,source,h.ags`).all(overtureJob);
    return {days,breakdowns:{
      source:groupTotals(groups,r=>r.source),category:groupTotals(groups,r=>leadKinds[r.kind] ?? r.kind),
      city:groupTotals(groups,r=>(r.city || r.ags)+' · '+(r.country || 'DE'))
    }};
  }
  const counts=db.prepare(`select ${dayOf('r.at')} day,sum(case when c.reason!='foundEmail' then c.n else 0 end) checks,
    sum(case when c.reason in ('email','phoneOnly') then c.n else 0 end) contacts
    from scraper_runs r left join scraper_web_counts c on c.run=r.id where r.status='page' and r.at>=? group by day`).all(since);
  const start=db.prepare("select min(at) t from scraper_runs where status='page'").get().t;
  for(const key of ['checks','contacts']) series(key,counts.map(r=>({day:r.day,n:r[key]})),start);
  // A native source may finish without reporting inserts, so missing counts stay unknown.
  series('imports',db.prepare(`select ${dayOf('r.at')} day,sum(m.inserted) n from scraper_native_metrics m join scraper_runs r on r.id=m.run
    where r.at>=? and m.inserted is not null group by day`).all(since),null);
  const categories=new Map(catalog.categories.map(c=>[c.id,c.category]));
  const groups=db.prepare(`select r.service,p.name profile,json_extract(p.config,'$.engine') source,count(*) n
    from ${qualifiedSearch} r join scraper_profiles p on p.id=r.profile group by r.service,p.id`).all();
  return {days,breakdowns:{category:groupTotals(groups,r=>categories.get(r.service) ?? 'Mimo aktuální katalog'),
    source:groupTotals(groups,r=>({bing:'Bing',seznam:'Seznam'})[r.source] ?? r.source),
    profile:groupTotals(groups,r=>r.profile)}};
}

function groupTotals(rows,label) {
  const totals=new Map();
  for(const row of rows){const name=label(row);totals.set(name,(totals.get(name) ?? 0)+row.n);}
  return [...totals].map(([name,n])=>({name,n})).sort((a,b)=>b.n-a.n || a.name.localeCompare(b.name,'cs'));
}
