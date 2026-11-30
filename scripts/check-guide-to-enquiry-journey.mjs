import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const read = file => fs.readFileSync(file, 'utf8');
const site = read('assets/site.js');
const bridge = read('assets/seo-referral-hubs.js');
const host = 'https://www.atmosferi.com';

// Test the exact pages that previously dropped the source after leaving a guide.
const bridgeVersions = [];
for (const page of ['services.html', 'pricing.html', 'websites.html', 'films.html']) {
  const html = read(page);
  const bridgeTags = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)]
    .map(match => match[1]).filter(href => href.startsWith('assets/seo-referral-hubs.js?v='));
  assert.equal(bridgeTags.length, 1, page + ': a single versioned referral bridge must load');
  bridgeVersions.push(bridgeTags[0]);
  assert.equal((html.match(/seo-referral-hubs\.js/g) || []).length, 1,
    page + ': bridge should load only once');
  assert(html.includes('<link rel="canonical" href="' + host + '/' + page + '">'),
    page + ': canonical must stay clean and free of tracking codes');
}
assert.equal(new Set(bridgeVersions).size, 1, 'Hubs must load the same referral bridge revision');
assert(read('architectural-rendering-glazing-reflection-transparency-review.html').includes('src="assets/site.js"'),
  'specialist article must load existing referral code');
assert(read('architectural-visualisation-services-for-architects.html').includes('src="assets/site.js"'),
  'rendering landing must load existing referral code');
// The script cache version changes whenever forms are updated. The contract is
// the real attribution transport, not an obsolete query-string revision.
const contactHtml = read('contact.html');
assert(/<script\b[^>]*\bsrc="assets\/site\.js(?:\?v=[^"]+)?"[^>]*><\/script>/.test(contactHtml),
  'contact form must load the first-party site attribution script');
assert(site.includes('via: referralCode() || undefined'),
  'contact form must retain its allowlisted guide origin on submission');
assert(read('start.html').includes('via: via || undefined'),
  'brief form must retain only the coarse source on submission');
assert(site.includes('via: referralCode() || undefined'), 'contact form attaches coarse source only on submission');
assert(!/(document\.cookie|localStorage|sessionStorage|fetch\()/.test(bridge),
  'the referral bridge must not collect browsing data, use storage or send pageviews');

function simulate(pathAndQuery, scripts, type, hrefs) {
  const url = new URL(pathAndQuery, host);
  const links = hrefs.map(current => ({
    current,
    getAttribute(name) { return name === 'href' ? this.current : null; },
    set href(value) { this.current = value; }
  }));
  const handlers = [];
  const definition = type === 'Article'
    ? JSON.stringify({'@graph':[{'@type':'Article'}]})
    : JSON.stringify({'@graph':[{'@type':'WebPage'},{'@type':'Service'}]});
  const document = {
    readyState: 'loading',
    body: {classList: {contains: () => false, toggle: () => {}}},
    addEventListener(name, fn) { if (name === 'DOMContentLoaded') handlers.push(fn); },
    querySelector() { return null; },
    getElementById() { return null; },
    querySelectorAll(selector) {
      if (selector === 'a[href]') return links;
      if (selector === 'script[type="application/ld+json"]') return [{textContent:definition}];
      return [];
    }
  };
  const location = {pathname:url.pathname, search:url.search, href:url.href, origin:url.origin};
  const context = {location, document, window:{addEventListener() {}}, URL, URLSearchParams};
  for (const script of scripts) vm.runInNewContext(script, context, {timeout:3000});
  assert(handlers.length >= 1, 'scripts must register DOM-ready handlers');
  for (const handler of handlers) handler();
  return links.map(x => x.current);
}

// Guide -> Services hub: no pageview telemetry; just a short allowlisted query code.
const fromGuide = simulate(
  '/architectural-rendering-glazing-reflection-transparency-review.html', [site], 'Article',
  ['services.html', 'pricing.html', 'websites.html',
   'architectural-visualisation-services-for-architects.html',
   'contact.html', 'https://other.example/start.html', '#reflect', 'mailto:info@atmosferi.com']
);
for (let i=0; i<5; i++)
  assert(new URL(fromGuide[i], host).searchParams.get('via') === 'guide_technical',
    'guide must preserve source on directly related service/hub/enquiry link '+i);
assert.equal(fromGuide[5], 'https://other.example/start.html', 'external link unchanged');
assert.equal(fromGuide[6], '#reflect', 'on-page anchor unchanged');
assert.equal(fromGuide[7], 'mailto:info@atmosferi.com', 'email link unchanged');

// Services hub -> correct commercial page -> project brief; language and visualisation preset survive.
const fromServices = simulate(fromGuide[0], [site, bridge], 'Service',
  ['architectural-visualisation-services-for-architects.html', 'pricing.html',
   'websites.html', 'contact.html', '/guides', 'https://other.example/contact.html']);
for (let i=0; i<4; i++)
  assert.equal(new URL(fromServices[i], host).searchParams.get('via'),'guide_technical',
    'services hub must forward allowlisted source to commercial/enquiry route '+i);
assert.equal(fromServices[4], '/guides','unrelated guides path unchanged');
assert.equal(fromServices[5], 'https://other.example/contact.html','external site untouched');

const fromVisualService = simulate(fromServices[0], [site], 'Service',
  ['start.html?lang=en', 'contact.html', 'pricing.html', 'work.html']);
const visualBrief = new URL(fromVisualService[0], host);
assert.equal(visualBrief.searchParams.get('via'), 'guide_technical',
  'guide origin survives article -> hub -> rendering service -> brief');
assert.equal(visualBrief.searchParams.get('from'), 'viz',
  'rendering service must still preselect visualisations');
assert.equal(visualBrief.searchParams.get('lang'), 'en','existing locale preserved');
assert.equal(new URL(fromVisualService[1],host).searchParams.get('via'), 'guide_technical');
assert.equal(new URL(fromVisualService[2],host).searchParams.get('via'), 'guide_technical',
  'service -> pricing intermediate step must keep source');
assert.equal(fromVisualService[3], 'work.html','unrelated navigation not tagged');

// Both direct and multi-hop pricing/website links retain existing form preselection.
const fromPricing = simulate(fromGuide[1], [bridge], 'WebPage',
  ['start.html?from=viz', 'websites.html', 'services.html',
   'architectural-visualisation-services-for-architects.html',
   '#price', 'https://other.example/pricing.html']);
const pricedBrief = new URL(fromPricing[0],host);
assert.equal(pricedBrief.searchParams.get('via'),'guide_technical');
assert.equal(pricedBrief.searchParams.get('from'),'viz','pricing preset not lost');
assert.equal(new URL(fromPricing[1],host).searchParams.get('via'),'guide_technical');
assert.equal(new URL(fromPricing[3],host).searchParams.get('via'),'guide_technical');
assert.equal(fromPricing[4],'#price');
assert.equal(fromPricing[5],'https://other.example/pricing.html');
const fromWebsites = simulate(fromPricing[1], [bridge], 'WebPage',
  ['start.html?from=web', 'contact.html', 'index.html#services']);
assert.equal(new URL(fromWebsites[0],host).searchParams.get('via'),'guide_technical',
  'source must survive guide -> pricing -> websites -> brief');
assert.equal(new URL(fromWebsites[0],host).searchParams.get('from'),'web');
assert.equal(new URL(fromWebsites[1],host).searchParams.get('via'),'guide_technical');
assert.equal(fromWebsites[2],'index.html#services','unrelated home link untouched');

// Localized commercial paths must keep editorial attribution and the correct form preset.
const localizedTargets = [
  ['nettsider-for-arkitekter.html', 'nb'],
  ['creation-site-web-pour-architectes.html', 'fr'],
  ['web-pro-developersky-projekt.html', 'cs'],
  ['site-web-programme-immobilier.html', 'fr'],
  ['nettsider-for-boligprosjekter.html', 'nb']
];
for (const [file, lang] of localizedTargets) {
  assert(read(file).includes('src="assets/site.js"'), file + ': attribution script loaded');
  const fromLocalHub = simulate('/services.html?via=guide_digital', [site, bridge], 'Service', [file]);
  assert.equal(new URL(fromLocalHub[0],host).searchParams.get('via'), 'guide_digital', file + ': hub attribution');
  const fromArticle = simulate('/prepare-architecture-projects-for-website.html', [site], 'Article', [file]);
  assert.equal(new URL(fromArticle[0],host).searchParams.get('via'), 'guide_digital', file + ': direct article attribution');
  const localBrief = simulate(fromLocalHub[0], [site], 'Service', ['start.html?lang='+lang+'&from=web']);
  assert.equal(new URL(localBrief[0],host).searchParams.get('via'), 'guide_digital');
  assert.equal(new URL(localBrief[0],host).searchParams.get('lang'), lang);
  assert.equal(new URL(localBrief[0],host).searchParams.get('from'), 'web');
}
assert(read('services.html').includes('href="interactive-floor-plan-design-real-estate.html"'), 'floor plan commercial service discoverable from service hub');

// Film / tour guides have a static commercial path and explicit film preset.
for (const [file, topic] of [
  ['architectural-animation-brief-shot-list-checklist.html', 'guide_visualisation'],
  ['architectural-360-virtual-tour-mobile-qa-checklist.html', 'guide_visualisation'],
  ['architectural-film-website-playback-accessibility-qa.html', 'guide_digital']
]) {
  const page = read(file);
  assert(page.includes('src="assets/site.js"'), file + ': attribution script loaded');
  assert(/href="films\.html(?:#tour360)?"/.test(page), file + ': direct service link');
  assert(page.includes('href="start.html?from=film"'), file + ': relevant brief');
  const links = simulate('/'+file, [site], 'Article', ['films.html#tour360','start.html?from=film']);
  assert.equal(new URL(links[0],host).searchParams.get('via'),topic);
  assert.equal(new URL(links[0],host).hash,'#tour360');
  assert.equal(new URL(links[1],host).searchParams.get('from'),'film');
  assert.equal(new URL(links[1],host).searchParams.get('via'),topic);
  const brief = simulate(links[0], [bridge], 'Service', ['start.html?from=film&lang=de']);
  const url = new URL(brief[0],host);
  assert.equal(url.searchParams.get('via'),topic);
  assert.equal(url.searchParams.get('lang'),'de');
  assert.equal(url.searchParams.get('from'),'film');
}
assert(read('services.html').includes('href="films.html"'), 'films accessible from services');
const filmHub = simulate('/pricing.html?via=guide_visualisation',[bridge],'WebPage',['films.html']);
assert.equal(new URL(filmHub[0],host).searchParams.get('via'),'guide_visualisation');

// Hub category links use the same code. Invalid or PII-like values never propagate.
const fromCategory = simulate('/services.html?via=guides_visualisation',[site,bridge],'Service',
  ['architectural-visualisation-services-for-architects.html', 'start.html?lang=de']);
assert.equal(new URL(fromCategory[0],host).searchParams.get('via'),'guides_visualisation');
assert.equal(new URL(fromCategory[1],host).searchParams.get('lang'),'de');
const forged = simulate('/pricing.html?via=someone%40example.com',[bridge],'WebPage',
  ['start.html?from=web','services.html']);
assert.deepEqual(forged,['start.html?from=web','services.html'],
  'unknown source values and arbitrary query strings must not propagate');
const direct = simulate('/websites.html',[bridge],'WebPage',['start.html?from=web']);
assert.equal(direct[0],'start.html?from=web',
  'visitors who did not come from guides must not acquire invented attribution');

console.log('Guide -> services/pricing/websites -> commercial service -> contact/brief: coarse attribution and presets retained without storage, telemetry or unsafe cross-origin links.');
