import fs from 'node:fs';
import assert from 'node:assert/strict';

const file = 'interactive-floor-plans-property-development-website.html';
const html = fs.readFileSync(file, 'utf8');
const url = 'https://www.atmosferi.com/' + file;
const title = 'Interactive Floor Plans for Property Development Websites | Atmosferi';
const description = 'Interactive floor plans for residential developments: decide when a unit list, clickable floorplate or 3D apartment selector makes sense, and what to check before launch.';

assert(html.includes('<html lang="en">'), 'the English guide must remain in English');
assert.equal((html.match(/<h1(?:\s|>)/gi) || []).length, 1, 'a single H1');
assert(html.includes('<title>' + title + '</title>'), 'concise, specific search title');
assert(html.includes('<meta name="description" content="' + description + '">'), 'search snippet');
for (const key of ['og:title', 'twitter:title']) {
  assert(html.includes('<meta ' + (key.startsWith('og:') ? 'property' : 'name') + '="' + key + '" content="' + title + '">'), 'share title ' + key);
}
for (const key of ['og:description', 'twitter:description']) {
  assert(html.includes('<meta ' + (key.startsWith('og:') ? 'property' : 'name') + '="' + key + '" content="' + description + '">'), 'share description ' + key);
}
assert(html.includes('<link rel="canonical" href="' + url + '">'), 'canonical must stay unchanged');
assert(/<meta name="robots" content="index, follow/.test(html), 'indexable guide');
assert(fs.readFileSync('sitemap.xml', 'utf8').includes('<loc>' + url + '</loc>'), 'published guide stays in sitemap');

const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] || '{}');
const article = schema['@graph']?.find(n => n['@type'] === 'Article');
const page = schema['@graph']?.find(n => n['@type'] === 'WebPage');
assert(article && page, 'real Article and WebPage schema');
assert.equal(page.url, url, 'WebPage schema URL');
assert.equal(page.name, title, 'WebPage schema title follows meta');
assert.equal(page.description, description, 'WebPage schema description follows meta');
assert.equal(article.description, description, 'Article schema description follows meta');
assert.equal(article.datePublished, '2026-11-01', 'original publication date preserved');
assert.equal(article.dateModified, '2026-11-29', 'actual substantial revision date');
assert(html.includes('Published 1 November 2026 · updated 29 November 2026'), 'dateModified visible to readers');

const decision = html.match(/<section id="decision">([\s\S]*?)<\/section>/)?.[1] || '';
assert(decision.includes('Quick answer · Which floor plan format?'), 'answer-first summary');
for (const phrase of ['Few easily distinguished apartments', 'Building position affects the choice', 'Multiple buildings or complex spatial relationships']) {
  assert(decision.includes(phrase), 'decision alternative: ' + phrase);
}
for (const linked of ['interactive-floor-plan-design-real-estate.html', 'property-development-websites-and-visualisations.html']) {
  assert(fs.existsSync(linked), 'linked commercial service exists: ' + linked);
  assert(decision.includes('href="' + linked + '"'), 'buyer can find service from decision section: ' + linked);
}
const comparison = html.match(/<section id="comparison">([\s\S]*?)<\/section>/)?.[1] || '';
assert.equal((comparison.match(/<th scope="col">/g) || []).length, 3, 'comparison has accessible column headers');
assert(comparison.includes('3D building or apartment selector'), '3D option still covered');
assert(comparison.includes('Unit list with filters'), 'simpler alternative retained');

const availability = html.match(/<section id="availability">([\s\S]*?)<\/section>/)?.[1] || '';
assert(availability.trimStart().startsWith('<h2>Interactive does not mean live or accurate.</h2>'),
  'section should start with its semantic heading before related content');
assert(availability.includes('href="property-development-website-unit-availability-sync.html"'), 'availability source linked');
for (const [,anchor] of html.matchAll(/href="#([^"]+)"/g)) {
  assert(html.includes('id="' + anchor + '"'), 'broken anchor ' + anchor);
}
for (const [,ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
  if (/^(?:https?:|mailto:|tel:|#)/.test(ref)) continue;
  const local = ref.replace(/^\//, '').split(/[?#]/)[0];
  assert(fs.existsSync(local), 'missing linked local file ' + local);
}
console.log('Interactive floor-plan guide SEO OK: specific title and snippet, matching schema, decision summary, semantics, service paths and sitemap.');
