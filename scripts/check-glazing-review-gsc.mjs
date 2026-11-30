import fs from 'node:fs';
import assert from 'node:assert/strict';

const file='architectural-rendering-glazing-reflection-transparency-review.html';
const html=fs.readFileSync(file,'utf8');
const url='https://www.atmosferi.com/'+file;
const title='Architectural Glazing Reflections: Visual QA Checklist | Atmosferi';
const description='Check glass reflections and transparency in architectural renderings: review vision glazing, spandrels, mullions and reflected context against approved facade drawings.';

assert(html.includes('<html lang="en">'),'the specialist guide stays English');
assert.equal((html.match(/<h1(?:\s|>)/gi)||[]).length,1,'one H1');
for(const decl of [
  '<title>'+title+'</title>',
  '<meta name="description" content="'+description+'">',
  '<meta property="og:title" content="'+title+'">',
  '<meta property="og:description" content="'+description+'">',
  '<meta name="twitter:title" content="'+title+'">',
  '<meta name="twitter:description" content="'+description+'">',
  '<link rel="canonical" href="'+url+'">'
]) assert(html.includes(decl),'missing matching SEO metadata: '+decl);
assert(/<meta name="robots" content="index, follow/.test(html),'article remains indexable');
assert.equal(fs.readFileSync('sitemap.xml','utf8').split('<loc>'+url+'</loc>').length-1,1,'canonical once in sitemap');

const raw=html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
assert(raw,'JSON-LD exists');
const graph=JSON.parse(raw)['@graph']||[];
const article=graph.find(x=>x['@type']==='Article');
const webpage=graph.find(x=>x['@type']==='WebPage');
assert(article&&webpage,'Article and WebPage schema retained');
assert.equal(webpage.url,url,'canonical schema URL');
assert.equal(webpage.name,title,'WebPage schema title follows meta');
assert.equal(webpage.description,description,'WebPage description follows meta');
assert.equal(article.description,description,'Article description follows meta');
assert.equal(article.datePublished,'2026-11-03','original publication date preserved');
assert.equal(article.dateModified,'2026-11-30','substantive modification date correct');
assert(html.includes('Published 3 November 2026 · updated 30 November 2026'),'update date visible');

const opening=html.match(/<article class="guide-article">([\s\S]*?)<section id="scope">/)?.[1]||'';
assert(opening.includes('Quick glazing review · Before you approve the render'),'answer-first checklist');
for(const term of [
 'Glass looks like a mirror:', 'Every panel looks transparent:', 'Frames or joints look wrong:',
 'Dusk imagery looks misleading:', 'Drawing and glazing schedule:', 'Decision owner:',
 'Comparison:', 'Status:'
]) assert(opening.includes(term),'missing buyer-friendly glazing check '+term);
assert(opening.includes('not an actual client approval'),'no fictional client claim');
assert(opening.includes('rendering cannot establish glazing performance'),'visual vs technical validation is clear');
assert(opening.includes('href="architectural-visualisation-services-for-architects.html"'),
  'commercial offer accessible from top of guide');
assert(fs.existsSync('architectural-visualisation-services-for-architects.html'),'service target exists');

const sectionIds=[...html.matchAll(/<section id="([^"]+)"/g)].map(m=>m[1]);
assert.equal(sectionIds.length,16,'all 16 original editorial sections remain');
const toc=[...html.matchAll(/<a href="#([^"]+)"/g)].map(m=>m[1]);
assert.equal(toc.length,12,'all 12 original TOC anchors remain');
assert(toc.every(x=>sectionIds.includes(x)),'TOC anchors exist');
const fiction=html.match(/<section id="fiction">([\s\S]*?)<\/section>/)?.[1]||'';
assert(fiction.includes('Fictional illustrative example, not an Atmosferi commission'),
 'fictional source remains transparent');
assert(fiction.includes('No glazing performance or product identity is claimed.</p><div class="guide-table-wrap">'),
 'table is not nested inside a paragraph');
assert(!fiction.includes('</table></div></p>'),'fiction table does not close an orphan paragraph');
assert(fiction.includes('<th scope="col">Zone</th>'),'comparison table remains accessible');
const check=html.match(/<section id="check">([\s\S]*?)<\/section>/)?.[1]||'';
assert(check.startsWith('<h2>Glazing visualisation sign-off checklist</h2><ul class="guide-checklist">'),
 'checklist is directly under its heading without invalid paragraph nesting');
assert(!check.includes('</p></p>'),'checklist is free of double closing paragraph');
assert(check.includes('Rendering alone cannot establish it.'),'technical limitation stays visible');
assert(html.includes('<a href="architectural-visualisation-services-for-architects.html">Architectural visualisation services ↗</a>'),
 'related services link specific to visualisation');
for(const [,href] of html.matchAll(/(?:href|src)="([^"]+)"/g)){
  if(/^(?:https?:|mailto:|tel:|#)/.test(href))continue;
  const local=href.replace(/^\//,'').split(/[?#]/)[0];
  if(local==='guides'){
    const config=JSON.parse(fs.readFileSync('vercel.json','utf8'));
    assert(config.rewrites?.some(x=>x.source==='/guides'&&x.destination==='/guides.html'),
     'guides route rewrite retained');
  } else assert(fs.existsSync(local),'broken local link '+local);
}
console.log('Glazing reflections SEO OK: indexability, aligned schema, 16 sections, real service, quick QA and valid table/checklist markup.');
