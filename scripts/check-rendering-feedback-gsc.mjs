import fs from 'node:fs';
import assert from 'node:assert/strict';

const file = 'architectural-rendering-feedback-revision-checklist.html';
const html = fs.readFileSync(file, 'utf8');
const url = 'https://www.atmosferi.com/' + file;
const title = 'Architectural Rendering Feedback Checklist & Comment Template | Atmosferi';
const description = 'Use an architectural rendering feedback template to write clear revision notes, check drawing accuracy, assign decisions and approve final visualisations.';

assert(html.includes('<html lang="en">'), 'the English guide must remain in English');
assert.equal((html.match(/<h1(?:\s|>)/gi) || []).length, 1, 'one visible H1');
for (const item of [
  '<title>' + title + '</title>',
  '<meta name="description" content="' + description + '">',
  '<meta property="og:title" content="' + title + '">',
  '<meta property="og:description" content="' + description + '">',
  '<meta name="twitter:title" content="' + title + '">',
  '<meta name="twitter:description" content="' + description + '">',
  '<link rel="canonical" href="' + url + '">'
]) assert(html.includes(item), 'search/social canonical metadata missing: ' + item);
assert(/<meta name="robots" content="index, follow/.test(html), 'guide should be indexable');
assert.equal(fs.readFileSync('sitemap.xml', 'utf8').split('<loc>'+url+'</loc>').length-1, 1,
  'canonical guide URL present once in sitemap');

const raw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
assert(raw, 'structured data exists');
const graph = JSON.parse(raw)['@graph'] || [];
const article = graph.find(item => item['@type'] === 'Article');
const webpage = graph.find(item => item['@type'] === 'WebPage');
assert(article && webpage, 'Article and WebPage schema types');
assert.equal(webpage.url, url, 'canonical schema URL');
assert.equal(webpage.name, title, 'WebPage title matches meta');
assert.equal(webpage.description, description, 'WebPage description matches meta');
assert.equal(article.description, description, 'Article description matches meta');
assert.equal(article.datePublished, '2026-11-02', 'original datePublished stays unchanged');
assert.equal(article.dateModified, '2026-11-29', 'substantive update date correct');
assert(html.includes('Published 2 November 2026 · updated 29 November 2026'),
  'updated date visible to readers');

const opening = html.match(/<article class="guide-article">([\s\S]*?)<section id="review-goal">/)?.[1] || '';
assert(opening.includes('Copy-ready template · One comment per change'), 'quick copy-ready note before long article');
for (const term of [
  'View / preview:', 'Category:', 'Location:', 'Change requested:', 'Approved reference:',
  'Keep unchanged:', 'Decision owner:', 'Status:', 'Verify on next preview:'
]) assert(opening.includes(term), 'missing review note field ' + term);
assert(opening.includes('not an actual Atmosferi client instruction'), 'fictional template transparent');
assert(opening.includes('href="architectural-visualisation-services-for-architects.html"'),
  'editorial guide must link to real visualisation service');
assert(fs.existsSync('architectural-visualisation-services-for-architects.html'), 'service target exists');

const sections = [...html.matchAll(/<section id="([^"]+)"/g)].map(m=>m[1]);
assert.equal(sections.length, 9, 'retain nine original substantive sections');
const toc = [...html.matchAll(/<a href="#([^"]+)"/g)].map(m=>m[1]);
assert.equal(toc.length, 9, 'retain nine TOC links');
assert(toc.every(id=>sections.includes(id)), 'all table of contents links resolve');
assert(html.includes('Fictional annotation') && html.includes('Fictional revision register'),
  'existing illustrative material must remain clearly labelled');
const types = html.match(/<section id="types">([\s\S]*?)<\/section>/)?.[1]||'';
assert.equal((types.match(/<th scope="col">/g)||[]).length,3,'comparison headers are accessible');
const material = html.match(/<section id="materials">([\s\S]*?)<\/section>/)?.[1]||'';
assert(material.trimStart().startsWith('<h2>Discuss materials, light and realism separately.</h2>'),
  'section starts with heading');
for (const [, ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
  if (/^(?:https?:|mailto:|tel:|#)/.test(ref)) continue;
  const local = ref.replace(/^\//, '').split(/[?#]/)[0];
  if (local==='guides'){
    const config=JSON.parse(fs.readFileSync('vercel.json','utf8'));
    assert(config.rewrites?.some(x=>x.source==='/guides'&&x.destination==='/guides.html'),
      '/guides rewrite remains configured');
  } else assert(fs.existsSync(local), 'missing local link ' + local);
}
console.log('Rendering-feedback guide SEO OK: title/meta/schema, original and revised dates, practical feedback template, service route and nine sections.');
