import fs from 'node:fs';
import assert from 'node:assert/strict';

const file = 'architecture-project-case-study-website-template.html';
const html = fs.readFileSync(file, 'utf8');
const url = 'https://www.atmosferi.com/' + file;
const title = 'Architecture Case Study Template for Portfolio Websites | Atmosferi';
const description = 'Use an architecture case study template with project facts, client brief, design decisions, drawings, accurate project status, credits and a clear enquiry link.';

assert(html.includes('<html lang="en">'), 'English editorial guide');
assert.equal((html.match(/<h1(?:\s|>)/gi) || []).length, 1, 'one H1');
for (const expected of [
  '<title>' + title + '</title>',
  '<meta name="description" content="' + description + '">',
  '<meta property="og:title" content="' + title + '">',
  '<meta property="og:description" content="' + description + '">',
  '<meta name="twitter:title" content="' + title + '">',
  '<meta name="twitter:description" content="' + description + '">',
  '<link rel="canonical" href="' + url + '">'
]) assert(html.includes(expected), 'SEO metadata missing ' + expected);
assert(/<meta name="robots" content="index, follow/.test(html), 'indexable guide');
assert.equal(
  fs.readFileSync('sitemap.xml', 'utf8').split('<loc>' + url + '</loc>').length - 1,
  1, 'canonical URL once in sitemap'
);

const schemaText = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
assert(schemaText, 'structured data present');
const graph = JSON.parse(schemaText)['@graph'];
const article = graph.find(n => n['@type'] === 'Article');
const webpage = graph.find(n => n['@type'] === 'WebPage');
assert(article && webpage, 'Article and WebPage schema types');
assert.equal(webpage.url, url, 'canonical schema URL');
assert.equal(webpage.name, title, 'WebPage name matches title');
assert.equal(webpage.description, description, 'WebPage description matches meta');
assert.equal(article.description, description, 'Article description matches meta');
assert.equal(article.datePublished, '2026-11-22', 'original datePublished preserved');
assert.equal(article.dateModified, '2026-11-29', 'substantive update date correct');
assert(html.includes('Published 22 November 2026 · updated 29 November 2026'), 'dates visible');

const quick = html.match(/<article class="guide-article">([\s\S]*?)<section id="audience">/)?.[1] || '';
assert(quick.includes('Quick answer · Seven parts of a strong architecture case study'),
  'short decision answer before full guide');
for (const term of ['project name and truthful status', 'brief and constraint',
  'design response', 'legible plan or other evidence', 'outcome or current phase']) {
  assert(quick.includes(term), 'seven-part summary missing ' + term);
}
assert(quick.includes('href="#layout"'), 'quick jump to template');
const layout = html.match(/<section id="layout">([\s\S]*?)<\/section>/)?.[1] || '';
for (const term of ['Copy-ready architecture case study template',
  'Editable text outline · Not a real commission', 'PROJECT: [Approved project title]',
  'TYPE / LOCATION:', 'STATUS / DATE:', 'OUR ROLE / CREDITS:',
  'THE BRIEF', 'THE DESIGN PROBLEM', 'OUR RESPONSE',
  'THE EVIDENCE', 'OUTCOME / CURRENT STATUS', 'NEXT STEP']) {
  assert(layout.includes(term), 'copy-ready template missing ' + term);
}
assert(layout.includes('href="websites-for-architects.html"'), 'commercial offer naturally linked');
assert(fs.existsSync('websites-for-architects.html'), 'offering page exists');
assert(layout.includes('do not make up a location, result or contribution'), 'prevent fabricated projects');
assert(html.includes('Fictional illustrative example only. This is not an Atmosferi commission'),
  'fictional sample remains explicitly labelled');

const sections = [...html.matchAll(/<section id="([^"]+)"/g)].map(m=>m[1]);
const anchors = [...html.matchAll(/<a href="#([^"]+)"/g)].map(m=>m[1]);
assert.equal(sections.length, 12, 'original twelve editorial sections preserved');
assert(anchors.length >= 12 && anchors.every(a=>sections.includes(a)),
  'all table of contents and template anchors resolve');
assert(html.includes('href="contact.html"'), 'retained enquiry CTA');
for(const [,href] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
  if (/^(?:https?:|mailto:|tel:|#)/.test(href)) continue;
  const local = href.replace(/^\//, '').split(/[?#]/)[0];
  if (local === 'guides') {
    const rules = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
    assert(rules.rewrites?.some(r=>r.source==='/guides' && r.destination==='/guides.html'),
      'guides rewrite');
  } else assert(fs.existsSync(local), 'missing local link ' + local);
}
console.log('Case study template SEO OK: specific search intent, truthful copyable template, dates, structured data, 12 sections and enquiry paths.');
