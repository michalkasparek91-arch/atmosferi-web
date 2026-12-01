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

const requiredSections = ['scope', 'journey', 'visuals', 'data', 'workflow', 'pricing', 'packages', 'faq', 'brief'];
for (const id of requiredSections) assert(html.includes('id="' + id + '"'), 'missing section ' + id);
for (const [_, target] of html.matchAll(/href="#([^"]+)"/g)) {
  assert(html.includes('id="' + target + '"'), 'broken anchor #' + target);
}
for (const [, ref] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
  if (/^(?:https?:|mailto:|#)/.test(ref)) continue;
  const local = ref.replace(/^\//, '').split(/[?#]/)[0];
  assert(fs.existsSync(local), 'broken local link or asset ' + local);
}
assert(prices.includes('<strong>€2,400</strong>') &&
  prices.includes('<strong>€400</strong>'), 'public compact portfolio and CGI starting prices');
assert(prices.includes('<strong class="p-card__quote">Tailored quote</strong>'),
  'developer websites must show a flexible offer instead of a fixed high entry price');
assert(html.includes('<strong>€2,400 for a compact architecture website</strong>'),
  'portfolio offer must be clearly distinguished from development websites');
assert(html.includes('<strong>quoted individually according to scope</strong>'),
  'development web projects need tailored quotes');
assert(html.includes('start from <strong>€400</strong>'), 'separately priced still CGI');
assert(html.includes('complex CRM integrations are quoted separately'),
  'complex integrations are never assumed in the Launch starting price');
assert(html.includes('fictional residential website concept'), 'demo clearly identified as a concept');
for (const referring of [
  'websites.html',
  'interactive-floor-plans-property-development-website.html',
  'interactive-site-plan-property-development-guide.html',
  'residential-development-website-content-checklist.html',
  'property-development-website-enquiry-handoff.html',
]) assert(read(referring).includes('href="' + file + '"'), referring + ': missing commercial path');
console.log('Property development SEO service passed: canonical, metadata, service schema, price parity, sitemap, assets, internal links and demo attribution.');

const packages=html.match(/<section id="packages">([\s\S]*?)<\/section>/)?.[1]||'';
for(const marker of ['Project presentation website','Website and architectural CGI','Interactive residential sales website','not fixed-price packages','recurring hosting, maintenance','acceptance criteria']) assert(packages.includes(marker),'project scope: '+marker);
assert.equal((packages.match(/<th scope="col">/g)||[]).length,3,'scope table accessible column headers');
assert(packages.includes('href="start.html?from=web&amp;offer=launch"'),'scope CTA selects existing Launch offer');
assert(prices.includes('href="start.html?from=web&amp;offer=launch"'),'Launch offer matches pricing');
const launchGuide=read('residential-development-website-content-checklist.html');
assert(launchGuide.includes('href="'+file+'#packages"'),'launch guide links comparison');
assert(launchGuide.includes('href="start.html?from=web&amp;offer=launch"'),'launch guide CTA selects existing Launch offer');
