import fs from 'node:fs';
import assert from 'node:assert/strict';

const read = file => fs.readFileSync(file, 'utf8');
const origin = 'https://www.atmosferi.com/';
const service = 'property-development-websites-and-visualisations.html';
const serviceHtml = read(service);
const sitemap = read('sitemap.xml');
const files = [
  'property-development-website-unit-availability-sync.html',
  'property-development-website-enquiry-handoff.html'
];
assert(fs.existsSync(service), 'specific residential developer service must exist');
assert(serviceHtml.includes('<link rel="canonical" href="' + origin + service + '">'),
  'developer service remains self-canonical');
assert(/<meta name="robots" content="index, follow/.test(serviceHtml),
  'developer service must remain indexable');

for (const file of files) {
  const html = read(file);
  const title = html.match(/<title>(.*?)<\/title>/)?.[1];
  assert(title?.length > 45, file + ': preserve substantive title');
  assert(html.includes('<link rel="canonical" href="' + origin + file + '">'),
    file + ': preserve canonical');
  assert(/<meta name="robots" content="index, follow/.test(html),
    file + ': indexable');
  assert.equal(sitemap.split('<loc>' + origin + file + '</loc>').length - 1, 1,
    file + ': one canonical in published sitemap');
  assert(serviceHtml.includes('href="' + file + '"'),
    file + ': reciprocal developer landing -> specialist guide');
  assert.equal((html.match(/<h1(?:\s|>)/gi) || []).length, 1,
    file + ': one H1');
  const sections = [...html.matchAll(/<section id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(sections.length, 10, file + ': retain ten substantive sections');
  const jsonLd = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  assert(jsonLd, file + ': structured data exists');
  const parsed = JSON.parse(jsonLd);
  assert((parsed['@graph'] || []).some(x => x['@type'] === 'Article'),
    file + ': Article structured data remains intact');
  const articleHtml = html.match(/<article class="guide-article">([\s\S]*?)<\/article>/)?.[1] || '';
  assert(articleHtml, file + ': article body found');
  assert.equal(articleHtml.split('href="' + service + '"').length - 1, 1,
    file + ': precisely one contextual service link in the editorial body');
  assert(articleHtml.includes('CRM integration'),
    file + ': avoid implying unpriced CRM integration is included');
  for (const [, target] of html.matchAll(/href="([^"]+)"/g)) {
    if (/^(?:https?:|mailto:|tel:|#)/.test(target)) continue;
    const local = target.replace(/^\//, '').split(/[?#]/)[0];
    if (local === 'guides') {
      const rewrites = JSON.parse(read('vercel.json')).rewrites || [];
      assert(rewrites.some(x => x.source === '/guides' && x.destination === '/guides.html'),
        'guides route must stay valid');
    } else assert(fs.existsSync(local), file + ': missing local target ' + local);
  }
}

const availability = read(files[0]);
const enquiry = read(files[1]);
const syncSection = availability.match(/<section id="sync">([\s\S]*?)<\/section>/)?.[1] || '';
assert(syncSection.includes('href="' + service + '"'),
  'availability guide must explain buyer-facing service scope at implementation decision');
assert(syncSection.includes('source system') && syncSection.includes('refresh interval'),
  'source ownership and updates matter more than an unsupported realtime promise');
assert(availability.includes('href="' + files[1] + '"'),
  'availability guide must connect to the actionable enquiry handoff guide');
assert(enquiry.includes('href="' + files[0] + '"'),
  'enquiry guide must keep reciprocal inventory-reference');
const first = enquiry.match(/<section id="problem">([\s\S]*?)<\/section>/)?.[1] || '';
assert(first.includes('href="' + service + '"'),
  'handoff guide must explain full-service scoping near its problem statement');
assert(first.includes('acceptance criteria'),
  'client-facing implementation must require an accepted CRM handoff');
assert(availability.includes('Fictional example, not a real Atmosferi client or case study.'),
  'illustrative availability example stays labelled');
assert(enquiry.includes('Fictional workflow, not a client project or measured result.'),
  'illustrative handoff example stays labelled');

console.log('Residential developer SEO buying paths passed: indexed guides -> concrete developer service, reciprocal related-guide links, honest scope, schema, ten original sections and sitemap.');
