export function initWebChecks(db) {
  db.exec(`create table if not exists web_checks(project text,at integer,host text,term text,city text,outcome text,email_found integer);
    create index if not exists web_checks_project_time on web_checks(project,at);`);
}

export function saveWebChecks(db,project,checks) {
  if (!checks?.length) return;
  const at=Date.now();
  const put=db.prepare('insert into web_checks values(?,?,?,?,?,?,?)');
  for(const c of checks) put.run(project,at,c.host,c.term,c.city,c.outcome,Number(Boolean(c.emailFound)));
  db.prepare('delete from web_checks where project=? and at<?').run(project,at-7*86400000);
}

export function recentWebChecks(db,project) {
  return db.prepare("select host,term,city,outcome,email_found,at from web_checks where project=? and outcome<>'email' order by at desc,rowid desc limit 20").all(project);
}
