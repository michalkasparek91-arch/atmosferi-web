import fs from 'node:fs';
import assert from 'node:assert/strict';

const file = 'architecture-project-case-study-website-template.html';
const html = fs.readFileSync(file, 'utf8');
const url = 'https://www.atmosferi.com/' + file;
const title = 'Architecture Case Study Template for Portfolio Websites | Atmosferi';
const description = 'Architecture case study template for portfolio websites: organize project facts, design brief, key decisions, drawings, real status, credits and client enquiries.';
assert(html.includes('<html lang="en">'), 'case-study guide language remains English');
assert.equal((html.match(/<h1(?:\s|>)/gi)||[]).length, 1, 'exactly one H1');
for (const declaration of [
  '<title>' + title + '</title>',
  '<meta name="description" content="' + description + '">',
  '<meta property="og:title" content="' + title + '">',
  '<meta property="og:description" content="' + description + '">',
  '<meta name="twitter:title" content="' + title + '">',
  '<meta name="twitter:description" content="' + description + '">',
  '<link rel="canonical" href="' + url + '">'
]) assert(html.includes(declaration), 'missing metadata: ' + declaration);
assert(/<meta name="robots" content="index, follow/.test(html), 'article must remain indexable');
assert.equal(fs.readFileSync('sitemap.xml','utf8').split('<loc>'+url+'</loc>').length-1, 1,
  'sitemap includes one canonical guide URL');
const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1]||'{}')['@graph']||[];
const article = graph.find(x=>x['@type']==='Article');
const page = graph.find(x=>x['@type']==='WebPage');
assert(article && page, 'valid WebPage and Article structured data');
assert.equal(page.url,url);
assert.equal(page.name,title);
assert.equal(page.description,description);
assert.equal(article.description,description);
assert.equal(article.datePublished,'2026-11-22','preserve original publication date');
assert.equal(article.dateModified,'2026-11-29','correct actual update date');
assert(html.includes('Published 22 November 2026 · updated 29 November 2026'),'visible update date');

const opening=html.match(/<article class="guide-article">([\s\S]*?)<section id="audience">/)?.[1]||'';
assert(opening.includes('Copy-ready outline · Architecture case study'),'useful outline before long explanation');
for(const part of ['Project and status:','Brief:','Design response:','Outcome:','Next step:'])
  assert(opening.includes(part),'template outline is missing '+part);
assert(opening.includes('Publish only facts, project roles and imagery you have permission to share'),
  'retain factual permission qualification');
assert(opening.includes('href="websites-for-architects.html"'),'contextual website service path');
assert(fs.existsSync('websites-for-architects.html'),'service page exists');
assert(html.includes('Fictional illustrative example only. This is not an Atmosferi commission'),
  'example must not be presented as an actual client job');
const sections=[...html.matchAll(/<section id="([^"]+)"/g)].map(m=>m[1]);
assert.equal(sections.length,12,'preserve 12 existing editorial sections');
const toc=[...html.matchAll(/<a href="#([^"]+)"/g)].map(m=>m[1]);
assert.equal(toc.length,12,'preserve 12 TOC entries');
assert(toc.every(id=>sections.includes(id)),'all TOC targets exist');
assert(html.includes('Suggested architecture project page structure'),'full outline table preserved');
for(const [,href] of html.matchAll(/(?:href|src)="([^"]+)"/g)){
  if(/^(?:https?:|mailto:|tel:|#)/.test(href))continue;
  const local=href.replace(/^\//,'').split(/[?#]/)[0];
  if(local==='guides'){
    const config=JSON.parse(fs.readFileSync('vercel.json','utf8'));
    assert(config.rewrites?.some(x=>x.source==='/guides'&&x.destination==='/guides.html'),
      'guides rewrite configured');
  } else assert(fs.existsSync(local),'missing local link '+local);
}
console.log('Case-study template SEO OK: metadata, Article dates, copy-ready outline, honest fictional example, service link, 12 sections and sitemap.');
