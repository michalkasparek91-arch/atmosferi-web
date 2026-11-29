import assert from 'node:assert/strict';
import test from 'node:test';
import {openPlan,overtureJob} from './lib/de-agency-plan.mjs';
import {initLibrary} from './lib/zrobee-scrapers.mjs';
import {scraperAnalytics} from './lib/scraper-analytics.mjs';

test('daily imports and discoveries use independent counters and local calendar days',t=>{
  const db=openPlan(':memory:');t.after(()=>db.close());
  const now=new Date(2026,10,28,13), yesterday=new Date(2026,10,27,23,59).getTime();
  db.prepare("update settings set value=? where key='import_metrics_since'").run(String(yesterday));
  db.prepare('insert into import_receipts values(?,?,?)').run('1',+now,2);
  const put=db.prepare(`insert into run_history(ags,kind,term,finished,status,pages,fetched,contacts) values('a','marketing',?,?,'done',1,?,?)`);
  put.run(overtureJob,yesterday,20,4);put.run('Marketingagentur',+now,10,3);
  const a=scraperAnalytics(db,'atmosferi',null,now);
  assert.equal(a.days.length,30);
  assert.equal(a.days.at(-3).imports,null);
  assert.deepEqual(a.days.at(-2),{day:'2026-11-27',checks:20,contacts:4,imports:0});
  assert.deepEqual(a.days.at(-1),{day:'2026-11-28',checks:10,contacts:3,imports:2});
  assert.deepEqual(a.breakdowns.source,[{name:'Overture Places',n:4},{name:'Vyhledávače',n:3}]);
  db.exec("update run_history set engine='seznam' where term='Marketingagentur'");
  assert.deepEqual(scraperAnalytics(db,'atmosferi',null,now).breakdowns.source,[{name:'Overture Places',n:4},{name:'Seznam',n:3}]);
});

test('Zrobee counts saved rows separately from checks and missing native reports',t=>{
  const db=openPlan(':memory:');t.after(()=>db.close());initLibrary(db);
  const now=new Date(),catalog={categories:[{id:'s',category:'Řemesla'}]};
  db.prepare('insert into scraper_profiles(id,name,config) values(1,?,?)').run('Brno',JSON.stringify({engine:'bing'}));
  db.prepare('insert into scraper_runs(id,profile,at,status) values(1,1,?,?)').run(+now,'page');
  db.exec("insert into scraper_web_counts values(1,'email',1),(1,'foundEmail',2),(1,'city',1);insert into scraper_results(profile,service,host) values(1,'s','example.org')");
  const a=scraperAnalytics(db,'zrobee',catalog,now);
  assert.equal(a.days.at(-1).checks,2);assert.equal(a.days.at(-1).contacts,1);assert.equal(a.days.at(-1).imports,null);
  assert.deepEqual(a.breakdowns.category,[{name:'Řemesla',n:1}]);
  assert.deepEqual(a.breakdowns.source,[{name:'Bing',n:1}]);
});
