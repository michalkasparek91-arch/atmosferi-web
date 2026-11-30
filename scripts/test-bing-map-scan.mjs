import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scanMap} from './map-browser/scan.mjs';
import {openPlan,updateControl} from './lib/de-agency-plan.mjs';
import {collectMapPage,initMaps,postalArea} from './bing-map-collector.mjs';

test('a virtualized list retains previous cards and stops only after a quiet bottom',async()=>{
  const pages=[['a','b'],['b'],['c','d']];
  let index=0;
  const saved=[];
  const result=await scanMap(null,{sample:()=>({cards:(pages[Math.min(index++,2)]).map(id=>({id})),moved:index<3}),
    wait:async()=>{},save:rows=>saved.push(...rows.map(r=>r.id))});
  assert.deepEqual(saved,['a','b','c','d']);
  assert.deepEqual([result.status,result.first,result.count],['stable',2,4]);
  const cap=await scanMap(null,{sample:()=>({cards:[{id:'a'}],moved:true}),wait:async()=>{},save:()=>{},limit:2});
  assert.equal(cap.status,'limited');
});

test('saturated queries schedule only local postal areas, persist partial cards and obey pause',async t=>{
  const db=openPlan(':memory:');t.after(()=>db.close());initMaps(db);
  db.exec(`insert into municipalities(ags,name,search_name,district,land,population) values('1','Berlin','berlin','','',1000);
    insert into jobs(ags,kind,term) values('1','marketing','Werbeagentur');
    insert into overture_sites(ags,searchTerm,url,title,placeId,datasets,address) values
      ('1','Werbeagentur','https://test.de','Test','o1','Overture','{"postcode":"10119","locality":"Berlin"}')`);
  const cards=Array.from({length:20},(_,i)=>({id:'ypid:'+i,name:'Firm '+i,address:i%2?'10115 Berlin':'20095 Hamburg'}));
  await collectMapPage(db,async(url,{save})=>{await save(cards);return {status:'stable',count:20,first:10,passes:7};});
  assert.deepEqual(db.prepare('select area from bing_map_scans order by area').all().map(r=>r.area),['','10115','10119']);
  let result=await collectMapPage(db,async(url,{save})=>{
    assert.match(url.searchParams.get('q'),/10115 Berlin/);await save([cards[0],{id:'ypid:20',name:'New'}]);throw Error('interrupted');
  });
  assert.equal(result.status,'error');
  assert.equal(db.prepare('select count(*) n from bing_map_places').get().n,21);
  assert.equal(db.prepare("select status from bing_map_scans where area='10115'").get().status,'error');
  updateControl(db,{paused:true});
  await collectMapPage(db,()=>assert.fail('paused map'));
  assert.equal(postalArea('12345 Berliner Straße','DE','Berlin'),'');
  assert.equal(postalArea('Brooklyn, New York, NY 10001','US','New York'),'10001');
});

