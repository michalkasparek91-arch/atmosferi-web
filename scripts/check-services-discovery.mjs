import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const read = file => fs.readFileSync(file, 'utf8');
const site = 'https://www.atmosferi.com';
const url = site + '/services.html';
const services = read('services.html');
const homepage = read('index.html');
const pricing = read('pricing.html');
const websites = read('websites.html');
const css = read('assets/home-f.css');
const sitemap = read('sitemap.xml');

assert(services.includes('<link rel="canonical" href="' + url + '">'), 'service hub self canonical');
assert(/<meta name="robots" content="index, follow/.test(services), 'service hub indexable');
assert((services.match(/<h1(?:\s|>)/gi) || []).length === 1, 'one service H1');
assert(sitemap.includes('<loc>' + url + '</loc>'), 'service hub in sitemap');
assert.equal((sitemap.match(/<loc>https:\/\/www\.atmosferi\.com\/services\.html<\/loc>/g) || []).length, 1, 'one service URL');

const lead = 'Architecture websites, web development and 3D visualisation for architecture studios and residential developers. One connected workflow brings project portfolios, architectural images, films and interactive presentations together.';
assert(services.includes('<p class="pagehead__lead">' + lead + '</p>'),
  'visible service introduction must explain who the work is for');
const dictionaryWindow = {};
vm.runInNewContext(read('assets/i18n-dict.js'), {window:dictionaryWindow}, {timeout:3000});
for (const lang of ['de','cs']) {
  const translation = dictionaryWindow.I18N_DICT?.[lang]?.[lead];
  assert(translation && translation.length > 100, 'missing ' + lang + ' translation for updated hero');
}
assert(services.includes('"serviceType": "Architecture website design, front-end development and 3D visualisation"'),
  'Service schema must describe all three disciplines, not only websites');
assert(services.includes('"name": "Architecture websites and 3D visualisation"'),
  'Service schema description should match visible offering');
const schemas=[...services.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
  .map(match=>JSON.parse(match[1]));
assert(schemas.some(s=>s['@type']==='Service' && s.url===url), 'Service JSON-LD canonical');
assert(schemas.some(s=>s['@type']==='BreadcrumbList'), 'BreadcrumbList JSON-LD');

const link = 'href="services.html"';
assert(homepage.includes('class="h-services__all-link" ' + link),
  'homepage needs a visible, crawlable link inside the services section');
assert(homepage.includes('<nav class="f-nav" aria-label="Main navigation"><a href="#work">Work</a><a href="#services">Services</a>'),
  'homepage sticky navigation should still scroll to the in-page services section');
for (const [file, html] of [
  ['index.html',homepage], ['pricing.html',pricing], ['websites.html',websites]
]) {
  const footer = html.slice(html.indexOf('<footer'));
  assert(footer.includes('<a ' + link + '>Services</a>'), file+': footer must link to real service URL');
}
assert(css.includes('.h-services__all-link:focus-visible'), 'homepage services link accessible by keyboard');
for (const path of [
  'websites-for-architects.html',
  'property-development-websites-and-visualisations.html',
  'architectural-visualisation-services-for-architects.html',
  'architektonicke-vizualizace-pro-architekty.html',
  'architekturvisualisierung-fuer-architekten.html'
]) {
  assert(fs.existsSync(path), 'service destination must exist: ' + path);
  assert(services.includes('href="' + path + '"'), 'service hub missing offered service: '+path);
}

console.log('Services discovery SEO OK: indexability metadata, truthful schema, translated lead, homepage/contextual links, 3 footer links and accessible focus.');
