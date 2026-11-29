import fs from 'node:fs';
import assert from 'node:assert/strict';

const file = 'property-development-websites-and-visualisations.html';
const origin = 'https://www.atmosferi.com';
const url = origin + '/' + file;
const html = fs.readFileSync(file, 'utf8');
const read = p => fs.readFileSync(p, 'utf8');
const sitemap = read('sitemap.xml');
const prices = read('pricing.html');

assert.match(html, /<html lang="en">/, 'English content');
assert.equal((html.match(/<h1(?:\s|>)/gi) || []).length, 1, 'one H1');
assert(html.includes('<link rel="canonical" href="' + url + '">'), 'self canonical');
assert(/<meta name="robots" content="index, follow/.test(html), 'indexable page');
assert(/<meta name="description" content="[^"]{90,180}"/.test(html), 'useful meta description');
assert(/<meta property="og:url" content="https:\/\/www.atmosferi.com\/property-development-websites-and-visualisations.html">/.test(html), 'matching OG URL');
const jsonLd = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
assert(jsonLd, 'JSON-LD exists');
const schema = JSON.parse(jsonLd);
const graph = schema['@graph'] || [];
assert(graph.some(item => item['@type'] === 'Service' && item.url === url), 'service entity');
assert(graph.some(item => item['@type'] === 'WebPage' && item.url === url), 'webpage entity');
assert(sitemap.includes('<loc>' + url + '</loc>'), 'sitemap includes page');
assert.equal((sitemap.match(new RegExp('<loc>' + url.replaceAll('.', '\\.') + '<\\/loc>', 'g')) || []).length, 1, 'one sitemap URL');

const requiredSections = ['scope', 'journey', 'visuals', 'data', 'workflow', 'pricing', 'faq', 'brief'];
for (const id of requiredSections) assert(html.includes('id="' + id + '"'), 'missing section ' + id);
for (const [_, target] of html.matchAll(/href="#([^"]+)"/g)) {
  assert(html.includes('id="' + target + '"'), 'broken anchor #' + target);
}
for (const [, ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
  if (/^(?:https?:|mailto:|#)/.test(ref)) continue;
  const local = ref.replace(/^\//, '').split(/[?#]/)[0];
  assert(fs.existsSync(local), 'broken local link or asset ' + local);
}
assert(prices.includes('€3,000') && prices.includes('€400'), 'published prices have changed: review landing page');
assert(html.includes('from <strong>€3,000</strong>') && html.includes('from <strong>€400</strong>'), 'starting prices');
assert(html.includes('fictional residential website concept'), 'demo clearly identified as a concept');
for (const referring of [
  'websites.html',
  'interactive-floor-plans-property-development-website.html',
  'interactive-site-plan-property-development-guide.html',
  'residential-development-website-content-checklist.html',
  'property-development-website-enquiry-handoff.html',
]) assert(read(referring).includes('href="' + file + '"'), referring + ': missing commercial path');
console.log('Property development SEO service passed: canonical, metadata, service schema, price parity, sitemap, assets, internal links and demo attribution.');
