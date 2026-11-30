import fs from 'node:fs';
import assert from 'node:assert/strict';

const origin='https://www.atmosferi.com';
const articleFile='zadani-webu-pro-developersky-projekt.html';
const serviceFile='web-pro-developersky-projekt.html';
const read=file=>fs.readFileSync(file,'utf8');
const article=read(articleFile);
const service=read(serviceFile);
const sitemap=read('sitemap.xml');
const hub=read('guides.html');
const generator=read('scripts/build-guides.mjs');
const url=origin+'/'+articleFile;

assert(article.includes('<html lang="cs">'),'article needs Czech language');
assert.equal(article.split('<h1').length-1,1,'article needs exactly one H1');
assert(article.includes('<link rel="canonical" href="'+url+'">'),'self canonical URL');
assert(/<meta name="robots" content="index, follow/.test(article),'indexable Article');
assert(article.includes('<meta property="og:url" content="'+url+'">'),'matching OG URL');
assert(article.includes('<meta name="description"'),'description');
assert(article.includes('name="viewport"'),'mobile viewport');

const jsonStartTag='<script type="application/ld+json">';
const jsonStart=article.indexOf(jsonStartTag);
const jsonEnd=article.indexOf('</script>',jsonStart);
assert(jsonStart>=0 && jsonEnd>jsonStart,'structured data exists');
const graph=JSON.parse(article.slice(jsonStart+jsonStartTag.length,jsonEnd))['@graph'];
assert(graph.some(node=>node['@type']==='WebPage'&&node.url===url&&node.inLanguage==='cs'),'WebPage entity');
assert(graph.some(node=>node['@type']==='Article'&&node.inLanguage==='cs'&&node.datePublished==='2026-11-30'&&node.dateModified==='2026-11-30'&&node.mainEntityOfPage['@id']===url+'#webpage'),'Article entity and verified date');

for(const id of ['cil','minimum','jednotky','soubory','struktura','prodej','rizika','test','vzor'])
  assert(article.includes('id="'+id+'"'),'missing useful section '+id);
for(const [,anchor] of article.matchAll(/href="#([^"]+)"/g))
  assert(article.includes('id="'+anchor+'"'),'broken in-article anchor '+anchor);
for(const code of ['unit_id','public_status','approved_at'])
  assert(article.includes('<code>'+code+'</code>'),'technical inventory field missing '+code);
assert(article.includes('Ilustrační struktura jednoho záznamu. Údaje jsou fiktivní.'),'example data must be marked fictional');
assert(article.includes('vzor zadání')&&article.includes('k rozhodnutí'),'copy-ready briefing template');
assert(article.includes('href="'+serviceFile+'"'),'editorial route to commercial service');
assert(article.includes('start.html?lang=cs&amp;from=web'),'correct Czech enquiry route');
assert(article.includes('není samozřejmou')||article.includes('samostatný požadavek'),'do not promise a generic CRM integration');
for(const [,ref] of article.matchAll(/(?:href|src)="([^"]+)"/g)){
  if(/^(?:https?:|mailto:|#)/.test(ref)) continue;
  const local=(ref.startsWith('/')?ref.slice(1):ref).split(/[?#]/)[0];
  if(local==='guides'){assert(fs.existsSync('guides.html'),'canonical /guides rewrite needs guides.html');continue;}
  assert(fs.existsSync(local),articleFile+': broken local link '+local);
}
assert(sitemap.includes('<loc>'+url+'</loc>'),'canonical URL must appear in sitemap');
assert.equal(sitemap.split('<loc>'+url+'</loc>').length-1,1,'single sitemap location');
assert(hub.includes('href="'+articleFile+'"'),'guide directory must include Czech article');
assert.equal(hub.split('href="'+articleFile+'"').length-1,1,'guide directory must include it exactly once');
const devStart=hub.indexOf('id="development" data-guide-section');
const devEnd=hub.indexOf('<section class="guidehub-section',devStart+1);
const developerSection=devStart>=0?hub.slice(devStart,devEnd>devStart?devEnd:undefined):'';
assert(developerSection&&developerSection.includes('href="'+articleFile+'"'),'Czech developer article must be in development section');
assert(generator.includes('public-consultation|developersk/'),'guide generator must keep Czech developer posts in development category');
const archiveCount=(hub.match(/<article class="guidehub-entry" data-guide-row/g)||[]).length;
const headerCount=hub.match(/([0-9]+) articles across four disciplines[.]/)?.[1];
assert.equal(Number(headerCount),archiveCount,'guide heading count must match generated archive');
const developmentCount=(developerSection.match(/<article class="guidehub-entry" data-guide-row/g)||[]).length;
const categoryCount=developerSection.match(/guidehub-section__count">([0-9]+) articles<[/]span>/)?.[1];
assert.equal(Number(categoryCount),developmentCount,'development category count must match its actual entries');
assert(developmentCount>=1,'development category should not be empty');
assert(service.includes('href="'+articleFile+'"'),'Czech commercial service links to guide');
assert(read('weby-pro-architekty.html').includes('href="'+serviceFile+'"'),'Czech architecture service links to developer offer');
assert(read('scripts/build-international-seo.mjs').includes('href="'+serviceFile+'"'),'generated architecture service preserves route');
assert(read('services.html').includes('href="'+serviceFile+'" lang="cs"'),'services hub exposes Czech commercial route');
console.log('CS developer briefing SEO passed: content, canonicals, structured data, sitemap, source-language links, usable template, lead route and generated archive.');
