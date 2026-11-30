import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openPlan} from './lib/de-agency-plan.mjs';
import {findSiteContact,readContact} from './lib/business-lead-web.mjs';
import {openContactCache} from './lib/contact-page-cache.mjs';
import {classifyLeadTerm} from './lib/business-lead-taxonomy.mjs';
import {initLibrary,saveProfile,changeProfile,runLibraryPage,profileCsv,libraryState} from './lib/zrobee-scrapers.mjs';

test('initialized dashboard can reopen while the collector holds a write transaction',()=>{
  const directory=mkdtempSync(join(tmpdir(),'scraper-dashboard-test-'));
  const file=join(directory,'plan.sqlite');
  const collector=openPlan(file);
  try {
    initLibrary(collector);collector.exec('begin immediate');
    const reader=openPlan(file);
    try {initLibrary(reader);assert.equal(libraryState(reader).errors,0);}
    finally {reader.close();}
  } finally {
    collector.close();
    rmSync(directory,{recursive:true});
  }
});

test('visible address, corporate alias, structured organisation and unrelated third party',()=>{
  const url=new URL('https://sample-agency.de/impressum');
  const email=html=>readContact(html,url).email[0];
  assert.equal(email('Mail: info {&auml;t) sample-agency . de'),'info@sample-agency.de');
  assert.equal(email('<a href="mailto:hallo@sample.de">Kontakt</a>'),'hallo@sample.de');
  assert.equal(email('<a href="mailto:info@unrelated.de">Partner</a>'),'');
  assert.equal(email('<div data-inbox="office@sample-agency.de"></div>'),'office@sample-agency.de');
  assert.equal(email('<script type="application/json">{"inbox":"office@sample-agency.de"}</script>'),'office@sample-agency.de');
  assert.equal(email('<div data-inbox="info@unrelated.de"></div>'),'');
  assert.ok(readContact('<a href="/podpora">Napište nám</a>',url).contactLinks.some(link=>link.pathname==='/podpora'));
  const json=org=>'<script type="application/ld+json">'+JSON.stringify({'@graph':[org]})+'</script>';
  assert.equal(email(json({'@type':'Organization',url:url.origin,email:'info@sample-agency.de'})),'info@sample-agency.de');
  assert.equal(email(json({'@type':'Organization',url:'https://unrelated.de',email:'info@sample-agency.de'})),'');
});

test('contact extraction reports an email even if the city check rejects the lead',async()=>{
  const url=new URL('https://brand.example/');
  const opts={read:async target=>({url:target,body:target.pathname==='/'?'<h1>Werbeagentur Köln</h1><a href="/impressum">Impressum</a>':'<a href="mailto:info@brand.example">Mail</a>'})};
  const site={url,type:'marketing',country:'DE',targetCity:'Bonn',searchTerm:'Werbeagentur',contactPaths:[],job:{},title:'Brand'};
  assert.equal(await findSiteContact(site,opts),null);
  assert.equal(site.webOutcome,'city');assert.equal(site.webEmailFound,true);
});

test('public operator mailbox and local branch win over credits and addresses of insurers',async()=>{
  const url=new URL('https://tinkerbelle-werbeagentur.de/');
  const html='<h1>Werbeagentur</h1>Marienplatz 8 1. Stock 82467 Garmisch-Partenkirchen. '+
    'Sitz des Versicherers: Teststraße 3 80636 München. Kontakt Köln '+
    '<a href="mailto:berlin@tinker-belle.de">Berlin</a> <a href="mailto:cologne@tinker-belle.de">Köln</a>';
  const opts={parse:readContact,read:async u=>({url:u,body:u.pathname==='/'?'<h1>Werbeagentur</h1>':html})};
  const site={url,country:'DE',type:'marketing',targetCity:'Köln',searchTerm:'Werbeagentur',contactPaths:['/impressum'],title:'Tinkerbelle',job:{}};
  assert.equal((await findSiteContact(site,opts)).email.value,'cologne@tinker-belle.de');
  // An agency whose imprint names another German town is kept with its own office city.
  const wrong={...site,targetCity:'München'};
  const moved=await findSiteContact(wrong,opts);
  assert.equal(moved.city,'Garmisch-Partenkirchen');
  assert.equal(moved.foundFor,'München');
  const abroad={...site,url:new URL('https://tinkerbelle-werbeagentur.com/'),targetCity:'München'};
  const foreignOffice='<h1>Werbeagentur</h1>1200 Pike Street 98101 Seattle <a href="mailto:hello@tinkerbelle-werbeagentur.com">Mail</a>';
  assert.equal(await findSiteContact(abroad,{parse:readContact,read:async u=>({url:u,body:foreignOffice})}),null);
  assert.equal(abroad.webOutcome,'city');
  const legal=new URL('/impressum',url);
  assert.equal(readContact('Telefon: 030 12345678 E-Mail: info@operator.de Umsatzsteuer-ID: DE123',legal).email[0],'info@operator.de');
  assert.equal(readContact('Technischer Kontakt Telefon: 030 12345678 E-Mail: info@vendor.de Umsatzsteuer-ID: DE123',legal).email[0],'');
  assert.equal(readContact('<base href="/"><a href="kontakt.html">Kontakt</a>',new URL('https://studio.de/services/design/')).contactLinks[0].pathname,'/kontakt.html');
});

test('the page cache restores evidence and links, expires records and skips private or parameterized responses',t=>{
  const cache=openContactCache(':memory:');t.after(()=>cache.close());
  const page=new URL('https://studio.de/'), link=new URL('/kontakt',page);
  const details={email:['info@studio.de',20],evidence:'Berlin',contactLinks:[link]};
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  cache.put(page,details,1000);
  assert.equal(cache.get(page).contactLinks[0].href,link.href);
  cache.put(link,details,0);
  assert.equal(cache.get(link),undefined);
  const query=new URL('?city=Berlin',page);
  cache.put(query,details,1000);
  assert.equal(cache.get(query),undefined);
  Date.now.mock.mockImplementation(()=>now+1001);
  assert.equal(cache.get(page),undefined);
});

test('digital agencies need first-party service evidence and linked contact pages can lead to the actual mailbox',async()=>{
  assert.ok(classifyLeadTerm('marketing','Werbeagentur','Ihre eCommerce-Agentur für Webdesign und Online-Marketing'));
  assert.ok(classifyLeadTerm('marketing','Digitalagentur','We are a global acting agency creating holistic digital solutions'));
  assert.equal(classifyLeadTerm('marketing','Werbeagentur','Online-Marketing im Magazin für E-Commerce'),null);
  const url=new URL('https://studio.example/');
  const bodies={'/':'<h1>Digitalagentur Berlin</h1><a href="/info">Kontakt</a>',
    '/info':'<a href="/kontakt/studio">Unser Studio</a>',
    '/kontakt/studio':'<span data-user="hello" data-domain="studio.example"></span>'};
  const site={url,type:'marketing',country:'DE',targetCity:'Berlin',searchTerm:'Digitalagentur',contactPaths:[],job:{},title:'Studio'};
  bodies['/kontakt/studio']+=' Berlin 10115 Berlin · Telefon: +49 30 12345678';
  const lead=await findSiteContact(site,{read:async target=>({url:target,body:bodies[target.pathname]}),parse:readContact});
  assert.equal(lead?.email?.value,'hello@studio.example');
  assert.equal(lead.email.source,'https://studio.example/kontakt/studio');
});

test('agency can identify its services in its own copy outside a headline',()=>{
  const page=readContact('<h1>Für Ihre Praxis</h1><p>Als spezialisierte Webdesign-Agentur für Ärzte entwickeln wir moderne Websites.</p>',new URL('https://brand.example'));
  assert.ok(classifyLeadTerm('marketing','Marketingagentur',page.services));
  assert.ok(classifyLeadTerm('marketing','Marketingagentur','Die Agentur für digitale Kommunikation'));
  assert.equal(classifyLeadTerm('marketing','Marketingagentur','Agentur für Arbeit'),null);
});

test('saved all-category profile resumes each cursor, records errors and exports only local results',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());initLibrary(db);
  const catalog={categories:['a','b'].map(id=>({id,name:id,category:'Služby',labels:{'en-US':id+' US'},phrases:[id]})),native:[]};
  const input={name:'Boston',engine:'bing',city:'Boston',country:'US'};
  const id=saveProfile(db,input,catalog);assert.equal(saveProfile(db,input,catalog),id);
  changeProfile(db,id,'start',catalog);
  await runLibraryPage(db,catalog,{searchPage:async()=>{throw Error('HTTP 429');}});
  assert.equal(libraryState(db).errors,1);
  const next=()=>db.prepare('update scraper_profiles set next_at=0').run();
  const queries=[];
  const searchPage=async(q,cc,l,e,c)=>{queries.push([q,c]);return {results:[{url:'https://brand.example/',title:'Brand'}],nextCursor:'2'};};
  const crawl=async candidate=>{candidate.webOutcome='email';candidate.webEmailFound=true;return {website:candidate.url.origin,company:'Brand',city:'Boston',email:{value:'info@brand.example',source:candidate.url.href}};};
  for(let i=0;i<4;i++){next();await runLibraryPage(db,catalog,{searchPage,crawl});}
  assert.deepEqual(queries,[['a US "Boston"',null],['b US "Boston"',null],['a US "Boston"','2'],['b US "Boston"','2']]);
  const state=libraryState(db);assert.equal(state.profiles[0].enabled,0);assert.equal(state.profiles[0].done,2);
  assert.equal(state.profiles[0].results,2);assert.ok(profileCsv(db,id,catalog).includes('info@brand.example'));
  assert.equal(state.outcomes.find(r=>r.outcome==='email').n,2);
  changeProfile(db,id,'repeat',catalog);assert.equal(libraryState(db).profiles[0].done,0);
  changeProfile(db,id,'pause',catalog);assert.equal(libraryState(db).profiles[0].enabled,0);
});
