import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scanMap} from './map-browser/scan.mjs';
import {findSiteContact,readContact} from './lib/business-lead-web.mjs';
import {mapCardsCsv} from './lib/country-export.mjs';
import {adminRow} from './find-business-leads.mjs';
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

test('website qualification keeps the public map contact and the origin of the description',async()=>{
  const url=new URL('https://agency.de/');
  const card={id:'ypid:1',website:url.href,name:'Agentur',phone:'+49 40 822138335',
    email:'info@agency.de',category:'Werbeagentur',address:'Altweg 10, 20095 Hamburg'};
  const site={url,mapCard:card,type:'marketing',country:'DE',countryName:'Německo',searchTerm:'Werbeagentur',
    title:'Agentur',targetCity:'Hamburg',contactPaths:[],engine:'overture',placeId:'bing:ypid:1',datasets:'Bing Maps'};
  const html='<title>Agentur</title><meta name="description" content="Wir gestalten Marken."><p>Altweg 10, 20095 Hamburg</p>';
  const lead=await findSiteContact(site,{read:async u=>({url:u,body:html}),parse:readContact});
  assert.equal(lead.email.value,card.email);
  assert.equal(lead.phone.value,'+4940822138335');
  assert.equal(lead.description,'Wir gestalten Marken.');
  assert.equal(lead.descriptionSource,url.href);
  assert.equal(lead.category.needsReview,true);
  assert.equal(site.webEmailFound,false);
  assert.match(adminRow(lead,'overture').notes,/Zdroj telefonu: https:\/\/www\.bing\.com\/maps/);
  assert.match(adminRow(lead,'overture').notes,/Popis firmy: Wir gestalten Marken\./);
  assert.equal(await findSiteContact({...site,mapCard:{...card,website:'https://another.de'}},{read:async u=>({url:u,body:html}),parse:readContact}),null);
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
  const csv=[...mapCardsCsv(db,'DE')].join('');
  assert.equal(csv.trimEnd().split('\r\n').length,22);
  assert.match(csv,/ypid:20/);
  updateControl(db,{paused:true});
  await collectMapPage(db,()=>assert.fail('paused map'));
  assert.equal(postalArea('12345 Berliner Straße','DE','Berlin'),'');
  assert.equal(postalArea('Brooklyn, New York, NY 10001','US','New York'),'10001');
});

