import fs from 'node:fs';
import assert from 'node:assert/strict';

const file = 'multilingual-architecture-portfolio-website-qa.html';
const html = fs.readFileSync(file, 'utf8');
const url = 'https://www.atmosferi.com/' + file;
const title = 'Multilingual Architecture Portfolio SEO Checklist | Atmosferi';
const description = 'Launch QA for multilingual architecture portfolios: project translations, self-canonicals, reciprocal hreflang, language switching, credits and enquiry routes.';

assert(html.includes('<html lang="en">'), 'the English guide must remain in English');
assert.equal((html.match(/<h1(?:\s|>)/gi) || []).length, 1, 'one H1');
for (const expected of [
  '<title>' + title + '</title>',
  '<meta name="description" content="' + description + '">',
  '<meta property="og:title" content="' + title + '">',
  '<meta property="og:description" content="' + description + '">',
  '<meta name="twitter:title" content="' + title + '">',
  '<meta name="twitter:description" content="' + description + '">',
  '<link rel="canonical" href="' + url + '">'
]) assert(html.includes(expected), 'missing correct SEO declaration: ' + expected);
assert(/<meta name="robots" content="index, follow/.test(html), 'guide must remain indexable');
const sitemap = fs.readFileSync('sitemap.xml', 'utf8');
assert.equal(sitemap.split('<loc>' + url + '</loc>').length - 1, 1, 'guide in sitemap exactly once');

const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
assert(match, 'structured data JSON-LD script');
const graph = JSON.parse(match[1])['@graph'];
const article = graph.find(item => item['@type'] === 'Article');
const webpage = graph.find(item => item['@type'] === 'WebPage');
assert(article && webpage, 'Article and WebPage structured data');
assert.equal(webpage.url, url, 'canonical schema URL');
assert.equal(webpage.name, title, 'WebPage schema name matches title');
assert.equal(webpage.description, description, 'WebPage description matches meta');
assert.equal(article.description, description, 'Article description matches meta');
assert.equal(article.datePublished, '2026-11-08', 'original datePublished preserved');
assert.equal(article.dateModified, '2026-11-29', 'last substantive update date correct');
assert(html.includes('Published 8 November 2026 · updated 29 November 2026'), 'dates visible to readers');

const opening = html.match(/<article class="guide-article">([\s\S]*?)<section id="intent">/)?.[1] || '';
assert(opening.includes('Quick launch test · One project, two languages'), 'quick decision criteria before detailed guide');
for (const term of ['Real content:', 'Self-canonical:', 'Reciprocal hreflang:', 'Usable journey:']) {
  assert(opening.includes(term), 'missing quick QA criterion ' + term);
}
assert(opening.includes('href="websites-for-architects.html"'), 'real commercial service path placed near answer');
assert(fs.existsSync('websites-for-architects.html'), 'linked commercial service exists');
assert(html.includes('href="https://developers.google.com/search/docs/specialty/international/localized-versions"'), 'link to authoritative Google hreflang guidance');

const sections = [...html.matchAll(/<section id="([^"]+)"/g)].map(m => m[1]);
assert.equal(sections.length, 13, 'retain all 13 editorial sections');
const toc = [...html.matchAll(/<a href="#([^"]+)"/g)].map(m => m[1]);
assert.equal(toc.length, 13, 'retain 13 TOC links');
assert(toc.every(ref => sections.includes(ref)), 'all table of contents links resolve');
assert(html.includes('Fictional example: one project in two languages'), 'fictional example clearly labelled');
assert(html.includes('No invented' ) === false, 'do not add generic unsupported claims');
assert(html.includes('self-canonical'), 'canonical advice preserved');
assert(html.includes('reciprocal en/de hreflang'), 'reciprocal implementation example preserved');
for (const [, href] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
  if (/^(?:https?:|mailto:|tel:|#)/.test(href)) continue;
  const local = href.replace(/^\//, '').split(/[?#]/)[0];
  if (local === 'guides') {
    const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
    assert(vercel.rewrites?.some(x=>x.source === '/guides' && x.destination === '/guides.html'), 'guides rewrite');
  } else assert(fs.existsSync(local), 'missing local link ' + local);
}
console.log('Multilingual architecture portfolio SEO OK: title/meta/schema, update date, Google guidance, concise QA, internal conversion link and 13 anchors.');
