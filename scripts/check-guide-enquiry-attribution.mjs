import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const load = path => fs.readFileSync(path, 'utf8');
const site = load('assets/site.js');
const start = load('start.html');
const guides = load('guides.html');
const indexJs = load('assets/guides-index.js');
const generator = load('scripts/build-guides.mjs');
const formScript = load('scripts/check-start-form.mjs');

assert(start.includes('via: via || undefined'), 'start form must transmit allowlisted via category');
assert(start.includes('var via = /^(guide_(article|digital|visualisation|development|technical)|guides_(hub|digital|visualisation|development|technical))$/'),
  'start form must reject arbitrary and PII-like attribution values');
assert(site.includes("via: referralCode() || undefined"),
  'contact form must transmit the same allowlisted category');
assert(site.includes('editorialArticleCache = editorialArticle()'),
  'Article pages must be recognized from their structured data');
assert(site.includes('url.origin !== location.origin'),
  'referral propagation must never apply to external domains');
assert(site.includes('target === \'start.html\' && visualPages.has(currentFile)'),
  'visualisation enquiries should preselect rendering rather than a website');
assert(indexJs.includes("choice[0] + '?via=guides_' + group.id"),
  'category service links must carry the coarse group category');
assert(indexJs.includes("'contact.html?via=guides_hub&lang=' + language"),
  'direct guide CTA must preserve locale and coarse source');
assert(guides.includes('href="contact.html?via=guides_hub"'),
  'guides need a crawlable no-JS contact link with category');
assert(generator.includes('href="contact.html?via=guides_hub"'),
  'guide CTA attribution must survive regeneration');
assert(formScript.includes('Start form QA'), 'keep existing inquiry validation');

function simulate(pathname, search, type, hrefs) {
  const links = hrefs.map(href => ({
    old: href,
    current: href,
    getAttribute(name) { return name === 'href' ? this.current : null; },
    set href(value) { this.current = value; }
  }));
  const eventHandlers = {};
  const definition = type === 'Article'
    ? JSON.stringify({'@graph':[{'@type':'Article'}]})
    : JSON.stringify({'@graph':[{'@type':'WebPage'},{'@type':'Service'}]});
  const document = {
    readyState: 'loading',
    body: {classList: {contains: () => false, toggle: () => {}}},
    addEventListener(name, callback) {eventHandlers[name] = callback;},
    querySelector() {return null;},
    getElementById() {return null;},
    querySelectorAll(selector) {
      if (selector === 'a[href]') return links;
      if (selector === 'script[type="application/ld+json"]') return [{textContent: definition}];
      return [];
    }
  };
  const location = {
    search, pathname,
    origin: 'https://www.atmosferi.com',
    href: 'https://www.atmosferi.com' + pathname + search
  };
  const window = {addEventListener() {}};
  vm.runInNewContext(site, {document, location, window, URL, URLSearchParams}, {timeout: 3000});
  assert(eventHandlers.DOMContentLoaded, 'site boot hook should exist');
  eventHandlers.DOMContentLoaded();
  return links.map(link => link.current);
}

const editorial = simulate(
  '/interactive-floor-plans-property-development-website.html', '', 'Article',
  ['property-development-websites-and-visualisations.html',
   'contact.html',
   'https://other.example/start.html',
   'mailto:info@atmosferi.com',
   '#decision']
);
assert.equal(editorial[0], '/property-development-websites-and-visualisations.html?via=guide_development');
assert.equal(editorial[1], '/contact.html?via=guide_development');
assert.equal(editorial[2], 'https://other.example/start.html', 'do not alter external links');
assert.equal(editorial[3], 'mailto:info@atmosferi.com', 'do not alter email links');
assert.equal(editorial[4], '#decision', 'do not alter section anchors');

const visual = simulate(
  '/architectural-visualisation-services-for-architects.html',
  '?via=guides_visualisation', 'Service',
  ['start.html?lang=en', 'contact.html', 'websites-for-architects.html']
);
const contactRoute = new URL(visual[1], 'https://www.atmosferi.com');
const startRoute = new URL(visual[0], 'https://www.atmosferi.com');
assert.equal(startRoute.searchParams.get('via'), 'guides_visualisation');
assert.equal(startRoute.searchParams.get('from'), 'viz');
assert.equal(startRoute.searchParams.get('lang'), 'en');
assert.equal(contactRoute.searchParams.get('via'), 'guides_visualisation');
assert.equal(visual[2], 'websites-for-architects.html', 'service pages do not tag unrelated links');

// Existing `guide_article` links remain accepted for backwards compatibility.
const legacy = simulate(
  '/architectural-visualisation-services-for-architects.html',
  '?via=guide_article', 'Service', ['start.html?lang=en']
);
assert.equal(new URL(legacy[0], 'https://www.atmosferi.com').searchParams.get('via'), 'guide_article',
  'pre-existing article-origin links remain accepted');

const forged = simulate(
  '/property-development-websites-and-visualisations.html',
  '?via=abc%40example.com', 'Service', ['start.html?from=web','contact.html']
);
assert(forged.every(link => !link.includes('via=')), 'reject unknown or PII-like source');
assert.equal(forged[0], '/start.html?from=web');

console.log('Guide-to-enquiry attribution passed: real Article vs Service links, contact transport, allowlisted sources, locale, viz preset and no cross-site tracking.');
