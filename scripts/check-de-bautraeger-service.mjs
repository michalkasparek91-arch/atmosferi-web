import fs from 'node:fs';
import assert from 'node:assert/strict';

const origin='https://www.atmosferi.com';
const pages = new Map([
  ['de','projektwebsite-bautraeger-3d-visualisierung.html'],
  ['en','property-development-websites-and-visualisations.html']
]);
const read = file => fs.readFileSync(file, 'utf8');
const sitemap=read('sitemap.xml');
const prices=read('pricing.html');
const englishUrl=origin+'/'+pages.get('en');
const germanUrl=origin+'/'+pages.get('de');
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
assert(german.includes('3.000 €')&&german.includes('400 €'),'German service prices');
assert(prices.includes('€3,000')&&prices.includes('€400'),'public starting-price parity');
assert(german.includes('fiktives Website-Konzept'),'fictional demo attribution');
assert(german.includes('start.html?lang=de'),'German-language contact flow');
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
assert(read('scripts/build-international-seo.mjs').includes('href="'+pages.get('de')+'"'),'German link must be preserved by build generator');
console.log('DE/EN developer landing SEO passed: reciprocal hreflang, sitemap, schema, prices, local links, navigation and demo attribution.');
