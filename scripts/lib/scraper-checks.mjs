import {findSiteContact} from './business-lead-web.mjs';

export function replayInput(site,phrases) {
  const {country,type,targetCity,searchTerm,title,contactPaths,catalogAddress}=site;
  return {country,type,targetCity,searchTerm,title,contactPaths,catalogAddress,job:Boolean(site.job),phrases,
    countryName:site.countryName,engine:site.engine,placeId:site.placeId,release:site.release,datasets:site.datasets,mapCard:site.mapCard};
}

export function phraseClassifier(phrases) {
  return (_kind,term,evidence)=>{
    const text=evidence.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
    return phrases.some(p=>text.includes(p)) ? {term} : null;
  };
}

export async function repeatCheck(db,{project,id,at},crawl=findSiteContact,deliver) {
  const row=db.prepare('select s.url,r.input from web_checks w join web_check_sources s on s.check_id=w.rowid join web_check_replays r on r.check_id=w.rowid where w.project=? and w.rowid=? and w.at=?').get(project,id,at);
  if(!row) throw Object.assign(Error('Původní zadání kontroly není k dispozici.'),{status:404});
  const site={...JSON.parse(row.input),url:new URL(row.url)};
  const lead=await crawl(site,site.phrases?{classify:phraseClassifier(site.phrases)}:{});
  const result={outcome:site.webOutcome || (lead?.email?'email':lead?'phoneOnly':'noContact'),at:Date.now(),email:lead?.email?.value,source:lead?.email?.source || lead?.phone?.source};
  if(lead?.email && deliver) Object.assign(result,await deliver(project,lead,site));
  db.prepare('update web_check_replays set result=? where check_id=? and exists(select 1 from web_checks where rowid=? and project=? and at=?)').run(JSON.stringify(result),id,id,project,at);
  return result;
}

export function initWebChecks(db) {
  db.exec(`create table if not exists web_checks(project text,at integer,host text,term text,city text,outcome text,email_found integer);
    create index if not exists web_checks_project_time on web_checks(project,at);
    create table if not exists web_check_sources(check_id integer primary key, url text, evidence_url text);
    create table if not exists web_check_replays(check_id integer primary key,input text not null,result text);
    create trigger if not exists expire_web_check_replay after delete on web_checks
    begin delete from web_check_replays where check_id=old.rowid; end;
    create trigger if not exists expire_web_check_source after delete on web_checks
    begin delete from web_check_sources where check_id=old.rowid; end;`);
}

export function saveWebChecks(db,project,checks) {
  if (!checks?.length) return;
  const at=Date.now();
  const put=db.prepare('insert into web_checks values(?,?,?,?,?,?,?)');
  const source=db.prepare('insert into web_check_sources values(?,?,?)');
  const replay=db.prepare('insert into web_check_replays(check_id,input) values(?,?)');
  for(const c of checks) {
    const row=put.run(project,at,c.host,c.term,c.city,c.outcome,Number(Boolean(c.emailFound)));
    if(c.url) source.run(row.lastInsertRowid,c.url,c.evidenceUrl??null);
    if(c.url && c.replay) replay.run(row.lastInsertRowid,JSON.stringify(c.replay));
  }
  db.prepare('delete from web_checks where project=? and at<?').run(project,at-7*86400000);
}

export function recentWebChecks(db,project) {
  return db.prepare("select host,term,city,outcome,email_found,at from web_checks where project=? and outcome<>'email' order by at desc,rowid desc limit 20").all(project);
}
