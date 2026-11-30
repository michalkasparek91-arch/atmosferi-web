import fs from 'node:fs';
import assert from 'node:assert/strict';

const file='interaktivni-vyber-bytu-pro-developersky-web.html';
const service='web-pro-developersky-projekt.html';
const brief='zadani-webu-pro-developersky-projekt.html';
const origin='https://www.atmosferi.com';
const url=origin+'/'+file;
const read=p=>fs.readFileSync(p,'utf8');
const article=read(file);
const sitemap=read('sitemap.xml');
const archive=read('guides.html');

assert(article.includes('<html lang="cs">'), 'Czech article language');
assert.equal(article.split('<h1').length-1, 1, 'exactly one article H1');
assert(article.includes('<meta name="robots" content="index, follow'), 'article indexability');
assert(article.includes('<link rel="canonical" href="'+url+'">'), 'self canonical');
assert(article.includes('<meta property="og:url" content="'+url+'">'), 'Open Graph URL');
assert(article.includes('<meta name="description" content="'), 'SEO description');
assert(article.includes('name="viewport"'), 'mobile viewport');

const startTag='<script type="application/ld+json">';
const start=article.indexOf(startTag);
const end=article.indexOf('</script>', start);
assert(start>=0&&end>start,'Article JSON-LD script');
const graph=JSON.parse(article.slice(start+startTag.length,end))['@graph'];
assert(graph.some(n=>n['@type']==='WebPage'&&n.url===url&&n.inLanguage==='cs'),'WebPage');
assert(graph.some(n=>n['@type']==='Article'&&n.inLanguage==='cs'&&n.datePublished==='2026-11-30'
  &&n.mainEntityOfPage['@id']===url+'#webpage'),'Article schema and canonical reference');

for(const id of ['rozhodnuti','varianty','vyber','data','mobil','vizualizace','poptavka','zadani','testy']){
  assert(article.includes('id="'+id+'"'),'missing useful section '+id);
  assert(article.includes('href="#'+id+'"'),'table of contents link missing '+id);
}
assert(article.includes('Katalog a filtry')&&article.includes('Klikací 2D podlaží')
  &&article.includes('3D / pohled na budovu'),'comparison of three solutions');
assert(article.includes('výběr bytů')&&article.includes('unit_id'),'buyer workflow and unit data');
assert(article.includes('lang=cs&amp;from=web'),'correct Czech web enquiry preset');
assert(article.includes('href="'+service+'"'),'direct commercial service');
assert(article.includes('href="'+brief+'"'),'practical project brief');
assert(read(service).includes('href="'+file+'"'),'incoming link from commercial developer page');
assert(read(brief).includes('href="'+file+'"'),'incoming link from Czech developer brief');

for(const [,target] of article.matchAll(/(?:href|src)="([^"]+)"/g)){
  if(/^(?:https?:|mailto:|#)/.test(target))continue;
  const path=target.replace(/^\//,'').split(/[?#]/)[0];
  if(path==='guides'){
    assert(fs.existsSync('guides.html'),'clean /guides rewrite');
  } else {
    assert(fs.existsSync(path), 'broken local link or asset: '+path);
  }
}
assert.equal(sitemap.split('<loc>'+url+'</loc>').length-1,1,'one sitemap canonical URL');
assert.equal(archive.split('href="'+file+'"').length-1,1,'one guide archive entry');
const startOfGroup=archive.indexOf('id="development" data-guide-section');
const endOfGroup=archive.indexOf('<section class="guidehub-section',startOfGroup+1);
const development=startOfGroup>=0
  ?archive.slice(startOfGroup,endOfGroup>startOfGroup?endOfGroup:undefined):'';
assert(development.includes('href="'+file+'"'),'Czech guide in the development category');
const categoryCount=(development.match(/<article class="guidehub-entry" data-guide-row/g)||[]).length;
const stated=development.match(/guidehub-section__count">([0-9]+) articles<[/]span>/)?.[1];
assert.equal(categoryCount,Number(stated),'development guide count');
const allCount=(archive.match(/<article class="guidehub-entry" data-guide-row/g)||[]).length;
const statedAll=archive.match(/([0-9]+) articles across four disciplines[.]/)?.[1];
assert.equal(allCount,Number(statedAll),'complete guide directory count');
assert(read('scripts/build-guides.mjs').includes('public-consultation|developersk/'),
  'generation groups developersky pages with property development');
assert(read('assets/site.js').includes('public-consultation|developersk/'),
  'editorial visitor attribution agrees with generation taxonomy');

console.log('CS apartment selection guide: canonical, schema, buyer decision content, mobile guidance, guides, sitemap, sources and leads passed.');
