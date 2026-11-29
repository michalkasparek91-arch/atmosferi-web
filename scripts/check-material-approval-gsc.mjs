import fs from 'node:fs';
import assert from 'node:assert/strict';

const file = 'architectural-rendering-material-finish-approval-checklist.html';
const html = fs.readFileSync(file, 'utf8');
const url = 'https://www.atmosferi.com/' + file;
const title = 'Architectural Rendering Material Approval Checklist | Atmosferi';
const description = 'Material approval checklist for architectural renderings: verify finish codes, texture scale, reflectance, consistent lighting and sign-off before delivery.';

assert(html.includes('<html lang="en">'), 'the material guide remains English');
assert.equal((html.match(/<h1(?:\s|>)/gi) || []).length, 1, 'one H1');
for (const declaration of [
  '<title>' + title + '</title>',
  '<meta name="description" content="' + description + '">',
  '<meta property="og:title" content="' + title + '">',
  '<meta property="og:description" content="' + description + '">',
  '<meta name="twitter:title" content="' + title + '">',
  '<meta name="twitter:description" content="' + description + '">',
  '<link rel="canonical" href="' + url + '">'
]) assert(html.includes(declaration), 'SEO metadata missing ' + declaration);
assert(/<meta name="robots" content="index, follow/.test(html), 'article must remain indexable');
assert.equal(fs.readFileSync('sitemap.xml','utf8').split('<loc>'+url+'</loc>').length-1, 1, 'article remains once in sitemap');

const raw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
assert(raw, 'structured data exists');
const graph = JSON.parse(raw)['@graph'] || [];
const article = graph.find(node => node['@type'] === 'Article');
const webpage = graph.find(node => node['@type'] === 'WebPage');
assert(article && webpage, 'Article and WebPage schema types');
assert.equal(webpage.url, url, 'canonical schema URL');
assert.equal(webpage.name, title, 'WebPage name must match title');
assert.equal(webpage.description, description, 'WebPage description must match meta');
assert.equal(article.description, description, 'Article description must match meta');
assert.equal(article.datePublished, '2026-11-03', 'original publication date preserved');
assert.equal(article.dateModified, '2026-11-29', 'substantive update date correct');
assert(html.includes('Published 3 November 2026 · updated 29 November 2026'), 'date visible to readers');

const opening=html.match(/<article class="guide-article">([\s\S]*?)<section id="scope">/)?.[1] || '';
assert(opening.includes('Copy-ready material sign-off · One finish, one decision'), 'summary sign-off before guide body');
for (const field of [
  'View / revision:', 'Finish code / schedule revision:', 'Product or design intent:',
  'Reference:', 'Texture and joints:', 'Image setup:', 'Visual decision:',
  'Technical material approval:', 'Owner and date:', 'Open issue / next check:'
]) assert(opening.includes(field), 'missing material approval field ' + field);
assert(opening.includes('not an actual client sign-off'), 'sample must not masquerade as client evidence');
assert(opening.includes('cannot approve physical product performance'), 'visual and technical approval must be separate');
assert(opening.includes('href="architectural-visualisation-services-for-architects.html"'), 'real service route near answer');
assert(fs.existsSync('architectural-visualisation-services-for-architects.html'), 'real service target exists');
assert(html.includes('<a href="architectural-visualisation-services-for-architects.html">Visualisation services for architects ↗</a>'), 'relevant service in related links');

const sections=[...html.matchAll(/<section id="([^"]+)"/g)].map(m=>m[1]);
assert.equal(sections.length,14,'retain 14 substantial editorial sections');
const toc=[...html.matchAll(/<a href="#([^"]+)"/g)].map(m=>m[1]);
assert(toc.length>=11,'retain original table of contents');
assert(toc.every(x=>sections.includes(x)),'all table of contents anchors work');
assert(html.includes('Fictional example'), 'existing illustrative example remains labelled');
assert(html.includes('<h2>Material approval checklist</h2>'), 'existing substantive material checklist preserved');
for (const [, ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
  if (/^(?:https?:|mailto:|tel:|#)/.test(ref)) continue;
  const local = ref.replace(/^\//, '').split(/[?#]/)[0];
  if (local==='guides'){
    const config=JSON.parse(fs.readFileSync('vercel.json','utf8'));
    assert(config.rewrites?.some(x=>x.source==='/guides'&&x.destination==='/guides.html'), 'guides route exists');
  } else assert(fs.existsSync(local), 'missing local file ' + local);
}
console.log('Material approval SEO OK: specific search snippet, schema dates, blank sign-off, real service route, original 14 sections and sitemap.');
