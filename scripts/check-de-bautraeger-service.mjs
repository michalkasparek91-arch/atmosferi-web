import fs from 'node:fs';
import assert from 'node:assert/strict';

const origin='https://www.atmosferi.com';
const pages = new Map([
  ['de','projektwebsite-bautraeger-3d-visualisierung.html'],
  ['en','property-development-websites-and-visualisations.html'],
  ['cs','web-pro-developersky-projekt.html'],
  ['fr','site-web-programme-immobilier.html'],
  ['nb','nettsider-for-boligprosjekter.html']
]);
const read = file => fs.readFileSync(file, 'utf8');
const sitemap=read('sitemap.xml');
const prices=read('pricing.html');
const englishUrl=origin+'/'+pages.get('en');
const germanUrl=origin+'/'+pages.get('de');
const czechUrl=origin+'/'+pages.get('cs');
const sitemapUrls=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);

for(const [lang,file] of pages){
  const html=read(file);
  const url=origin+'/'+file;
  assert(html.includes('<html lang="'+lang+'">'),file+': correct language');
  assert.equal((html.match(/<h1(?:\s|>)/gi)||[]).length,1,file+': one H1');
  assert(html.includes('<link rel="canonical" href="'+url+'">'),file+': self canonical');
  assert(/<meta name="robots" content="index, follow/.test(html),file+': indexability');
  assert(html.includes('<meta property="og:url" content="'+url+'">'),file+': Open Graph URL');
  assert(sitemapUrls.includes(url),file+': sitemap missing');
  assert.equal(sitemapUrls.filter(x=>x===url).length,1,file+': duplicate sitemap URL');
  const match=html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert(match,file+': missing structured data');
  const data=JSON.parse(match[1]);
  assert(data['@graph'].some(v=>v['@type']==='WebPage'&&v.url===url&&v.inLanguage===lang),file+': WebPage');
  assert(data['@graph'].some(v=>v['@type']==='Service'&&v.url===url),file+': Service');
  for(const [code,target] of pages){
    const href=origin+'/'+target;
    assert(html.includes('hreflang="'+code+'" href="'+href+'"'),file+': alternate '+code);
  }
  assert(html.includes('hreflang="x-default" href="'+englishUrl+'"'),file+': x-default');
  const block=sitemap.match(new RegExp('<url>\\s*<loc>'+url.replaceAll('.', '\\.')+'<\\/loc>([\\s\\S]*?)<\\/url>'))?.[1];
  assert(block,file+': sitemap entry');
  for(const [code,target] of pages){
    assert(block.includes('hreflang="'+code+'" href="'+origin+'/'+target+'"'),file+': sitemap alternate '+code);
  }
  assert(block.includes('hreflang="x-default" href="'+englishUrl+'"'),file+': sitemap default');
  for(const [,ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)){
    if(/^(?:https?:|mailto:|#)/.test(ref)) continue;
    const local=ref.replace(/^\//,'').split(/[?#]/)[0];
    assert(fs.existsSync(local),file+': broken local link '+local);
  }
}

const german=read(pages.get('de'));
const english=read(pages.get('en'));
assert(german.includes('2.400 €')&&german.includes('400 €')&&german.includes('individuell angeboten'),'German service explains low entry and individual quote');
assert(prices.includes('€2,400')&&prices.includes('€400')&&prices.includes('Tailored quote'),'public starting-price parity and tailored scope');
assert(german.includes('fiktives Website-Konzept'),'fictional demo attribution');
assert.equal((german.match(/href="start[.]html[?]lang=de&amp;from=web"/g)||[]).length,5,
  'all five German developer CTAs should preselect Website while preserving locale');
assert(!german.includes('href="start.html?lang=de"'),
  'unclassified German developer inquiry links must not return');
for(const id of ['leistungen','interessenten','wohnungsfinder','bilder','daten','zusammenarbeit','preise','fragen','anfrage']){
  assert(german.includes('id="'+id+'"'),'German service section '+id);
}
for(const [,anchor] of german.matchAll(/href="#([^"]+)"/g)){
  assert(german.includes('id="'+anchor+'"'),'unresolved anchor #'+anchor);
}
for(const path of [
  'webdesign-fuer-architekten.html',
  'architekturvisualisierung-fuer-architekten.html',
  'website-kosten-architekturbuero.html'
]){
  assert(read(path).includes('href="'+pages.get('de')+'"'),path+': German internal link');
}
assert(english.includes('href="'+pages.get('de')+'"'),'English reciprocal internal link');
assert(english.includes('href="'+pages.get('cs')+'"'),'English link to Czech developer offer');
assert(german.includes('href="'+pages.get('cs')+'"'),'German link to Czech developer offer');
const czech=read(pages.get('cs'));
assert(czech.includes('start.html?lang=cs'), 'Czech-language enquiry path');
assert(czech.includes('Meridian je fiktivní designový koncept'), 'Czech page: demo is fictional');
assert(czech.includes('od 2 400 €')&&czech.includes('od 400 €')&&czech.includes('individuálně podle rozsahu'), 'Czech service: affordable entry plus tailored quote');
assert(czech.includes('ne o kompletní web developerského projektu'), 'Czech page: no misleading full-package promise');
assert(czech.includes('href="architektonicke-vizualizace-pro-architekty.html"'), 'Czech visualisation path');
assert(czech.includes('href="weby-pro-architekty.html"'), 'Czech websites path');
assert(czech.includes('href="zadani-webu-pro-developersky-projekt.html"'), 'Czech service must link to the briefing guide');
assert(read('weby-pro-architekty.html').includes('href="web-pro-developersky-projekt.html"'), 'Czech architecture website page links developer service');
assert(read('scripts/build-international-seo.mjs').includes('href="web-pro-developersky-projekt.html"'), 'generator preserves Czech developer service path');
assert(read('services.html').includes('href="web-pro-developersky-projekt.html" lang="cs"'), 'service hub links Czech developer landing');
assert(read('assets/guides-index.js').includes("development: ['web-pro-developersky-projekt.html'"), 'Czech guide hub must link to the Czech service');
assert(read('architektonicke-vizualizace-pro-architekty.html').includes('href="web-pro-developersky-projekt.html"'), 'incoming internal link from the Czech visualisation service');
assert(read('scripts/build-international-seo.mjs').includes('href="'+pages.get('de')+'"'),'German link must be preserved by build generator');
console.log('CS/DE/EN developer landing SEO passed: reciprocal hreflang, sitemap, schema, prices, local links, navigation and demo attribution.');

for(const [lang,web,viz,priceMarker,demoMarker] of [
 ['fr','creation-site-web-pour-architectes.html','visualisation-architecturale-pour-architectes.html','devis sur mesure','concept de site résidentiel fictif'],
 ['nb','nettsider-for-arkitekter.html','arkitekturvisualisering-for-arkitekter.html','prises individuelt','fiktivt konsept']
]) {
 const file=pages.get(lang), html=read(file);
 assert.equal(html.split('href="start.html?lang='+lang+'&amp;from=web"').length-1,5,file+': correct five CTAs');
 assert(html.includes('2 400 €')&&html.includes('400 €')&&html.includes(priceMarker),file+': pricing parity');
 assert(html.includes(demoMarker),file+': demo disclaimer');
 for(const source of [web,viz]) {
   assert(read(source).includes('href="'+file+'"'),source+': developer service discovery');
   assert(html.includes('href="'+source+'"'),file+': reciprocal service link');
 }
 assert(read('services.html').includes('href="'+file+'"'),file+': service hub discovery');
}
