import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const read=file=>fs.readFileSync(file,'utf8');
const site=read('assets/site.js');
const bridge=read('assets/seo-referral-hubs.js');
const start=read('start.html');
const archive=read('guides.html');
const host='https://www.atmosferi.com';
const categories=['digital','visualisation','development','technical'];

const allowlist='guide_(article|digital|visualisation|development|technical)|guides_(hub|digital|visualisation|development|technical)';
for(const [file,source] of [
  ['assets/site.js',site],['assets/seo-referral-hubs.js',bridge],['start.html',start]
]) assert(source.includes(allowlist),file+': ten coarse old/new values must share one allowlist');
assert(!/(document\.cookie|sessionStorage|fetch\()/.test(bridge),'hub must not collect browser history');
assert(!/(document\.cookie|sessionStorage|fetch\()/.test(site),'site attribution must not collect pageviews');
assert(site.includes("var via = referralCode() || (editorialArticleCache ? articleTopic(currentFile) : '')"),
  'category source must be added only to actual editorial Articles');

const compiled=new vm.Script(site,{filename:'assets/site.js'});
function simulate(pathAndQuery,scripts,schemas,hrefs) {
  const url=new URL(pathAndQuery,host);
  const links=hrefs.map(current=>({
    current,
    getAttribute(name){return name==='href'?this.current:null;},
    set href(v){this.current=v;}
  }));
  const events=[];
  const document={
    readyState:'loading',
    body:{classList:{contains:()=>false,toggle:()=>{}}},
    addEventListener(name,fn){if(name==='DOMContentLoaded')events.push(fn);},
    querySelector(){return null;},
    getElementById(){return null;},
    querySelectorAll(selector){
      if(selector==='a[href]')return links;
      if(selector==='script[type="application/ld+json"]')
        return schemas.map(textContent=>({textContent}));
      return [];
    }
  };
  const ctx={document,location:{pathname:url.pathname,search:url.search,
    href:url.href,origin:url.origin},window:{addEventListener(){}},URL,URLSearchParams};
  for(const src of scripts) {
    if(src==='site')compiled.runInNewContext(ctx,{timeout:3000});
    else vm.runInNewContext(bridge,ctx,{timeout:3000});
  }
  for(const handler of events)handler();
  return links.map(x=>x.current);
}

// The generated archive is the source of truth for article taxonomy.
// Compare real client-side routing for EVERY indexed Article against it.
const all=new Map();
for(const category of categories){
  const block=archive.match(new RegExp(
    '<section class="guidehub-section wrap" id="'+category+'"[\\s\\S]*?<\\/section>'
  ))?.[0];
  assert(block,'missing generated archive group '+category);
  const files=[...block.matchAll(/<article class="guidehub-entry"[\s\S]*?<a href="([^"]+\.html)"/g)]
    .map(m=>m[1]);
  assert(files.length>0,category+': no published articles');
  for(const file of files){
    assert(!all.has(file),'article should belong to only one archive topic: '+file);
    all.set(file,category);
    const html=read(file);
    const schemas=[...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]
      .map(m=>m[1]);
    assert(schemas.some(s=>{
      try{
        const data=JSON.parse(s);
        const nodes=Array.isArray(data['@graph'])?data['@graph']:[data];
        return nodes.some(n=>[n['@type']].flat().includes('Article'));
      }catch{return false;}
    }),file+': expected published Article schema');
    const links=simulate('/'+file,['site'],schemas,['contact.html','pricing.html']);
    for(const result of links){
      assert.equal(new URL(result,host).searchParams.get('via'),'guide_'+category,
        file+': Article attribution must agree with the generated archive');
    }
  }
}
assert(all.size>=150,'expected full published editorial archive, not a few manually sampled guides');

// Future Article taxonomy changes must update the client classifier too.
assert(all.get('interactive-floor-plans-property-development-website.html')==='development');
assert.equal(all.get('zadani-webu-pro-developersky-projekt.html'),'development',
  'Czech developer briefing must be classified as development, not as generic website design');
const czechBrief='zadani-webu-pro-developersky-projekt.html';
const briefHtml=read(czechBrief);
const ldStartTag='<script type="application/ld+json">';
const ldStart=briefHtml.indexOf(ldStartTag);
const ldEnd=briefHtml.indexOf('</script>',ldStart);
assert(ldStart>=0 && ldEnd>ldStart,'Czech guide needs Article JSON-LD');
const briefSchemas=[briefHtml.slice(ldStart+ldStartTag.length,ldEnd)];
const czechDestination=simulate('/'+czechBrief,['site'],briefSchemas,['web-pro-developersky-projekt.html'])[0];
assert.equal(new URL(czechDestination,host).searchParams.get('via'),'guide_development',
  'Czech developer brief must preserve its development origin on the commercial page');
const czechInquiry=simulate(czechDestination,['site'],[JSON.stringify({'@type':'Service'})],
  ['start.html?lang=cs&from=web'])[0];
const czechRoute=new URL(czechInquiry,host);
assert.equal(czechRoute.searchParams.get('via'),'guide_development',
  'Czech commercial service must keep article origin on the enquiry form');
assert.equal(czechRoute.searchParams.get('lang'),'cs','Czech enquiry keeps language');
assert.equal(czechRoute.searchParams.get('from'),'web','Czech enquiry keeps website project type');
const germanCost = 'architekturvisualisierung-kosten.html';
assert.equal(all.get(germanCost),'visualisation','German rendering cost guide has the correct topic');
const germanCostHtml=read(germanCost);
assert(germanCostHtml.includes('<html lang="de">') && germanCostHtml.includes('400 € netto pro Bild'),'German guide language and stated studio starting price');
assert(germanCostHtml.includes('href="start.html?lang=de&amp;from=viz"'),'German guide has correct CTA');
assert(read('sitemap.xml').includes('<loc>'+host+'/'+germanCost+'</loc>'),'German cost guide included in sitemap');
for (const service of ['architekturvisualisierung-fuer-architekten.html','projektwebsite-bautraeger-3d-visualisierung.html']) {
  assert(read(service).includes('href="'+germanCost+'"'),'reciprocal German cost guide link from '+service);
  assert(germanCostHtml.includes('href="'+service+'"'),'German cost guide links back to '+service);
}
const germanSchemas=[...germanCostHtml.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const germanEnquiry=simulate('/'+germanCost,['site'],germanSchemas,['start.html?lang=de&from=viz'])[0];
assert.equal(new URL(germanEnquiry,host).searchParams.get('via'),'guide_visualisation');
assert.equal(new URL(germanEnquiry,host).searchParams.get('lang'),'de');
assert.equal(new URL(germanEnquiry,host).searchParams.get('from'),'viz');
const czechCost = 'kolik-stoji-architektonicka-vizualizace.html';
const czechCostHtml = read(czechCost);
assert.equal(all.get(czechCost),'visualisation','Czech cost guide topic');
assert(czechCostHtml.includes('od 400 € za pohled'),'Czech guide reflects studio pricing');
assert(czechCostHtml.includes('href="start.html?lang=cs&amp;from=viz"'),'Czech cost guide form');
for(const [locale, file] of [['cs',czechCost],['de',germanCost]]) {
  const page=read(file);
  for(const [lang,target] of [['cs',czechCost],['de',germanCost]]) {
    assert(page.includes('hreflang="'+lang+'" href="'+host+'/'+target+'"'),file+': reciprocal language '+lang);
  }
  assert(read('sitemap.xml').includes('<loc>'+host+'/'+file+'</loc>'),locale+': sitemap entry');
}
for (const service of ['architektonicke-vizualizace-pro-architekty.html','web-pro-developersky-projekt.html','architektonicka-vizualizace-bez-3d-modelu.html']) {
  assert(read(service).includes('href="'+czechCost+'"'),'Czech cost guide incoming '+service);
  assert(czechCostHtml.includes('href="'+service+'"'),'Czech cost guide outgoing '+service);
}
const czechCostSchemas=[...czechCostHtml.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const czechCostEnquiry=new URL(simulate('/'+czechCost,['site'],czechCostSchemas,['start.html?lang=cs&from=viz'])[0],host);
assert.equal(czechCostEnquiry.searchParams.get('via'),'guide_visualisation');
assert.equal(czechCostEnquiry.searchParams.get('lang'),'cs');
assert.equal(czechCostEnquiry.searchParams.get('from'),'viz');
assert(all.get('architecture-project-case-study-website-template.html')==='digital');
assert(all.get('architectural-rendering-feedback-revision-checklist.html')==='visualisation');
assert(all.get('architectural-rendering-glazing-reflection-transparency-review.html')==='technical');

// Simulate the real multi-hop chain for every article category, including
// the previously uninstrumented generic hubs.
for(const category of categories){
  const sample=[...all].find(([,topic])=>topic===category)?.[0];
  const html=read(sample);
  const schemas=[...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(m=>m[1]);
  const guide=simulate('/'+sample,['site'],schemas,['services.html'])[0];
  const via='guide_'+category;
  assert.equal(new URL(guide,host).searchParams.get('via'),via);
  const hub=simulate(guide,['site','bridge'],[JSON.stringify({'@type':'Service'})],
    ['architectural-visualisation-services-for-architects.html','pricing.html']);
  const visual=simulate(hub[0],['site'],[JSON.stringify({'@type':'Service'})],
    ['start.html?lang=en']);
  const brief=new URL(visual[0],host);
  assert.equal(brief.searchParams.get('via'),via,category+': category must survive all hops');
  assert.equal(brief.searchParams.get('from'),'viz',category+': visualisation preset stays');
  assert.equal(brief.searchParams.get('lang'),'en',category+': locale stays');
  assert.equal(new URL(hub[1],host).searchParams.get('via'),via,
    category+': pricing branch retains category too');
}

// A legacy source and a hub-origin source remain valid without relabelling.
for(const existing of ['guide_article','guides_hub','guides_digital',
  'guides_visualisation','guides_development','guides_technical']){
  const links=simulate('/pricing.html?via='+existing,['bridge'],[],
    ['start.html?from=web&lang=cs']);
  const out=new URL(links[0],host);
  assert.equal(out.searchParams.get('via'),existing,'backwards-compatible origin '+existing);
  assert.equal(out.searchParams.get('from'),'web');
  assert.equal(out.searchParams.get('lang'),'cs');
}
// No referrer tracking, arbitrary query code, external link mutation or invented source.
const invalid=simulate('/services.html?via=user%40example.com',['site','bridge'],[],
  ['start.html','https://outside.example/contact.html','mailto:info@atmosferi.com','#service']);
assert.equal(invalid[0],'/start.html');
assert(!invalid[0].includes('via='), 'invalid source must never be attached');
assert.equal(invalid[1],'https://outside.example/contact.html');
assert.equal(invalid[2],'mailto:info@atmosferi.com');
assert.equal(invalid[3],'#service');
const ordinary=simulate('/services.html',['site','bridge'],[],['start.html']);
assert.equal(ordinary[0],'/start.html','non-editorial link may be normalized but must remain untagged');
assert(!ordinary[0].includes('via='), 'non-editorial lead must not acquire an origin');

console.log('Article-topic enquiry attribution OK: '+all.size+
  ' real published Articles classified identically to the four guide archive categories; multi-hop forms, old codes, locale and privacy validated.');

const partnerGuide='architecture-website-and-visualisation-partner-guide.html';
const partnerHtml=read(partnerGuide);
assert.equal(all.get(partnerGuide),'digital','Cross-service buying guide uses digital topic');
assert(partnerHtml.includes('€2,400 for a compact architecture portfolio website')&&partnerHtml.includes('€400 per architectural still'),'Current studio starting prices');
assert(partnerHtml.includes('Fictional example, not a completed client project'),'Honest example');
for(const service of ['websites-for-architects.html','architectural-visualisation-services-for-architects.html','property-development-websites-and-visualisations.html']) {
 assert(read(service).includes('href="'+partnerGuide+'"'),service+': incoming buying guide link');
 assert(partnerHtml.includes('href="'+service+'"'),service+': outgoing service link');
}
assert(read('sitemap.xml').includes('<loc>'+host+'/'+partnerGuide+'</loc>'),'Buying guide discoverable');
const partnerSchemas=[...partnerHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const partnerEnquiry=new URL(simulate('/'+partnerGuide,['site'],partnerSchemas,['start.html'])[0],host);
assert.equal(partnerEnquiry.searchParams.get('via'),'guide_digital');
assert.equal(partnerEnquiry.searchParams.get('from'),null,'Do not force one service for a mixed brief');

const competitionGuide='architecture-competition-rendering-submission-checklist.html';
const competitionHtml=read(competitionGuide);
assert.equal(all.get(competitionGuide),'visualisation');
assert(competitionHtml.includes('href="studio.html#founder"')&&competitionHtml.includes('href="start.html?lang=en&amp;from=viz"'),'Competition guide has author and scoped CTA');
for(const [lang,file] of Object.entries({"en":"architectural-visualisation-services-for-architects.html","cs":"architektonicke-vizualizace-pro-architekty.html","de":"architekturvisualisierung-fuer-architekten.html","nb":"arkitekturvisualisering-for-arkitekter.html","fr":"visualisation-architecturale-pour-architectes.html"})){
 const html=read(file);
 const block=html.match(/<section id="competition-renderings">([\s\S]*?)<\/section>/)?.[1]||'';
 assert(block.includes('href="'+competitionGuide+'"'),'Competition guide link '+lang);
 assert(block.includes('href="start.html?lang='+lang+'&amp;from=viz"'),'Localized competition CTA '+lang);
 assert(competitionHtml.includes('href="'+file+'#competition-renderings"'),'Reciprocal service link '+lang);
}
const compSchemas=[...competitionHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const compEnquiry=new URL(simulate('/'+competitionGuide,['site'],compSchemas,['start.html?lang=en&from=viz'])[0],host);
assert.equal(compEnquiry.searchParams.get('via'),'guide_visualisation');
assert.equal(compEnquiry.searchParams.get('from'),'viz');

const outsourcingGuide='architectural-visualisation-outsourcing-guide.html', outsourcingHtml=read(outsourcingGuide);
assert.equal(all.get(outsourcingGuide),'visualisation');
assert(outsourcingHtml.includes('href="studio.html#founder"')&&outsourcingHtml.includes('€400 per architectural still, excluding VAT'),'Author and starting price');
for(const [lang,file] of Object.entries({"en":"architectural-visualisation-services-for-architects.html","cs":"architektonicke-vizualizace-pro-architekty.html","de":"architekturvisualisierung-fuer-architekten.html","nb":"arkitekturvisualisering-for-arkitekter.html","fr":"visualisation-architecturale-pour-architectes.html"})){
 const html=read(file), block=html.match(/<section id="outsourcing">([\s\S]*?)<\/section>/)?.[1]||'';
 assert(block.includes('href="'+outsourcingGuide+'" hreflang="en"'),'Localized guide link '+lang);
 assert(block.includes('href="start.html?lang='+lang+'&amp;from=viz"'),'Localized outsourcing CTA '+lang);
 assert(outsourcingHtml.includes('href="'+file+'#outsourcing"'),'Reciprocal outsourcing service '+lang);
}
assert(read('sitemap.xml').includes('<loc>'+host+'/'+outsourcingGuide+'</loc>'),'Outsourcing guide sitemap');
const outsourcingSchemas=[...outsourcingHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const outsourcingEnquiry=new URL(simulate('/'+outsourcingGuide,['site'],outsourcingSchemas,['start.html?lang=en&from=viz'])[0],host);
assert.equal(outsourcingEnquiry.searchParams.get('via'),'guide_visualisation');
assert.equal(outsourcingEnquiry.searchParams.get('from'),'viz');

const interiorBuyingGuide='architectural-cgi-for-interior-designers.html', interiorBuyingHtml=read(interiorBuyingGuide);
assert.equal(all.get(interiorBuyingGuide),'visualisation');
assert(interiorBuyingHtml.includes('href="studio.html#founder"')&&interiorBuyingHtml.includes('€400 per architectural still, excluding VAT'),'Author and starting price');
for(const [lang,file] of Object.entries({"en":"architectural-visualisation-services-for-architects.html","cs":"architektonicke-vizualizace-pro-architekty.html","de":"architekturvisualisierung-fuer-architekten.html","nb":"arkitekturvisualisering-for-arkitekter.html","fr":"visualisation-architecturale-pour-architectes.html"})){
 const html=read(file), block=html.match(/<section id="premium-interiors">([\s\S]*?)<\/section>/)?.[1]||'';
 assert(block.includes('href="'+interiorBuyingGuide+'" hreflang="en"'),'Localized guide link '+lang);
 assert(block.includes('href="start.html?lang='+lang+'&amp;from=viz"'),'Localized interiors CTA '+lang);
 assert(interiorBuyingHtml.includes('href="'+file+'#premium-interiors"'),'Reciprocal interiors service '+lang);
}
assert(read('sitemap.xml').includes('<loc>'+host+'/'+interiorBuyingGuide+'</loc>'),'Interior buying guide sitemap');
assert(read('interior-rendering-daylight-artificial-lighting-review.html').includes('href="'+interiorBuyingGuide+'"'),'Related technical guide links to buying guide');
const interiorBuyingSchemas=[...interiorBuyingHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const interiorBuyingEnquiry=new URL(simulate('/'+interiorBuyingGuide,['site'],interiorBuyingSchemas,['start.html?lang=en&from=viz'])[0],host);
assert.equal(interiorBuyingEnquiry.searchParams.get('via'),'guide_visualisation');
assert.equal(interiorBuyingEnquiry.searchParams.get('from'),'viz');

const villaGuide='architectural-cgi-for-luxury-villas.html', villaHtml=read(villaGuide);
assert.equal(all.get(villaGuide),'visualisation');
assert(villaHtml.includes('href="studio.html#founder"')&&villaHtml.includes('€400 per architectural still, excluding VAT'),'Author and starting price');
assert(villaHtml.includes('href="index.html#visuals"'),'Current portfolio link');
for(const [lang,file] of Object.entries({"en":"architectural-visualisation-services-for-architects.html","cs":"architektonicke-vizualizace-pro-architekty.html","de":"architekturvisualisierung-fuer-architekten.html","nb":"arkitekturvisualisering-for-arkitekter.html","fr":"visualisation-architecturale-pour-architectes.html"})){
 const html=read(file), block=html.match(/<section id="premium-exteriors">([\s\S]*?)<\/section>/)?.[1]||'';
 assert(block.includes('href="'+villaGuide+'" hreflang="en"'),'Localized guide link '+lang);
 assert(villaHtml.includes('href="'+file+'#premium-exteriors"'),'Reciprocal villa service '+lang);
}
assert(read('sitemap.xml').includes('<loc>'+host+'/'+villaGuide+'</loc>'),'Villa guide sitemap');
assert(read('architectural-cgi-for-interior-designers.html').includes('href="'+villaGuide+'"'),'Interior guide links villa guide');
const villaSchemas=[...villaHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const villaEnquiry=new URL(simulate('/'+villaGuide,['site'],villaSchemas,['start.html?lang=en&from=viz'])[0],host);
assert.equal(villaEnquiry.searchParams.get('via'),'guide_visualisation');
assert.equal(villaEnquiry.searchParams.get('from'),'viz');

const motionGuide='architectural-animation-and-360-tour-cost.html', motionHtml=read(motionGuide);
assert.equal(all.get(motionGuide),'visualisation');
assert(motionHtml.includes('href="studio.html#founder"'),'Motion guide author');
assert(motionHtml.includes('€1,200 for an architectural film')&&motionHtml.includes('€650 for a 360° tour'),'Motion guide published starting prices');
for(const price of ['€1,200','€650','€1,600','€400']) assert(read('pricing.html').includes('<strong>'+price+'</strong>'),'Motion price parity '+price);
for(const source of ['films.html','architectural-animation-brief-shot-list-checklist.html','architectural-360-virtual-tour-mobile-qa-checklist.html','architectural-cgi-for-luxury-villas.html']) assert(read(source).includes('href="'+motionGuide+'"'),'Motion guide incoming link '+source);
assert(read('sitemap.xml').includes('<loc>'+host+'/'+motionGuide+'</loc>'),'Motion guide sitemap');
const motionSchemas=[...motionHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const motionEnquiry=new URL(simulate('/'+motionGuide,['site'],motionSchemas,['start.html?lang=en&from=film'])[0],host);
assert.equal(motionEnquiry.searchParams.get('via'),'guide_visualisation');
assert.equal(motionEnquiry.searchParams.get('from'),'film');
const motionHub=simulate('/'+motionGuide,['site'],motionSchemas,['films.html#tour360'])[0];
const motionHubEnquiry=new URL(simulate(motionHub,['bridge'],[],['start.html?from=film'])[0],host);
assert.equal(motionHubEnquiry.searchParams.get('via'),'guide_visualisation');
assert.equal(motionHubEnquiry.searchParams.get('from'),'film');
