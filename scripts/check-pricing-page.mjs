import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const html=fs.readFileSync('pricing.html','utf8'),css=fs.readFileSync('assets/pricing-page.css','utf8');
assert(html.includes('<body class="f pricing-page">'));
assert(html.includes('assets/for-agencies.css'));
assert(html.includes('data-i18n-langs="en,de,cs,fr"'));
assert.equal((html.match(/class="p-card"/g)||[]).length,3);
assert.equal((html.match(/class="p-visual-price"/g)||[]).length,4);
assert(html.includes('02 / Visualisation &amp; motion'));
for(const n of ['€2,400','€400','€1,200','€650','€1,600'])assert(html.includes(n));
assert.equal((html.match(/class="p-card__quote"/g)||[]).length,2,'studio and development cards need a scoped quote instead of intimidating minimum prices');
for(const old of ['€3,000','€4,900','€8,900'])assert(!html.includes(old),'outdated minimum price displayed: '+old);
assert(!html.includes('Full visualisation suite included')&&!html.includes('One visualisation module included'));
assert(html.includes('Visuals &amp; CRM integrations priced separately'));
for(const offer of ['portfolio','practice','launch']){
  assert.equal(html.split('href="start.html?from=web&amp;offer='+offer+'"').length-1,1,
    'each package must preserve a distinct allowlisted offer on the web enquiry link: '+offer);
}
assert.equal((html.match(/href="start[.]html[?]from=web&amp;offer=/g)||[]).length,3,
  'all three web packages must link to the correct brief form with an offer tag');
assert(html.includes('href="start.html?from=viz"'),
  'visualisation enquiry must retain the visualization preset');
const compactQuestion='What is included in a website from €2,400?';
const compactAnswer='A compact, image-led architecture portfolio with responsive design, up to six simple pages and basic project editing.';
assert(html.includes('<summary>'+compactQuestion+'</summary>')&&html.includes(compactAnswer),
  'the accessible entry offer must describe its real scope and exclusions');
assert(html.includes('A compact portfolio has an accessible starting price; studio and property-development websites are quoted individually.'));
assert(!html.includes('id="stack"')&&!html.includes('assets/pricing.js'));
assert(html.includes('href="/guides?lang=en"')&&html.includes('data-footer-guides')&&html.includes('data-footer-agencies'), 'Localized footer links');
for(const anchor of ['index.html#work','index.html#services','index.html#visuals']) assert(html.includes('href="'+anchor+'"'), 'Footer must navigate back to homepage section '+anchor);
assert(fs.readFileSync('assets/pricing-page.js','utf8').includes("u.searchParams.set('lang',lang)"), 'Preserve language on subpage links');
const serviceRoutes = {
  studio: 'websites-for-architects.html',
  development: 'property-development-websites-and-visualisations.html',
  visualisation: 'architectural-visualisation-services-for-architects.html'
};
for (const [service,href] of Object.entries(serviceRoutes)) {
  assert(html.includes('href="' + href + '" hreflang="en" data-pricing-service="' + service + '"'),
    'pricing must provide a crawlable English service link: ' + service);
  assert(fs.existsSync(href), 'missing commercial service file: ' + href);
}
assert(html.includes('Additional CGI, films, 360° tours and complex integrations are priced separately.'),
  'retain clear excluded-scope pricing terms');
const localeSource = fs.readFileSync('assets/i18n.js','utf8');
for (const service of ['studio','development','visualisation']) {
  assert(localeSource.includes(service + ': {'), 'locale routing missing: ' + service);
}
for (const locale of ['de','cs','fr']) {
  assert(localeSource.includes('var destinationLang = destinations[lang] ? lang : "en";'),
    'unpublished language service must fall back to English');
}
assert(css.includes('@media(max-width:700px)'));
const ctx={window:{I18N_DICT:{}}};vm.runInNewContext(fs.readFileSync('assets/pricing-page-i18n.js','utf8'),ctx);
for(const lang of ['en','de','cs','fr'])assert(html.includes('data-i18n-langs="en,de,cs,fr"'));
for (const lang of ['de','cs','fr']) {
  for (const phrase of ['Explore the scope:', 'Architecture studio websites',
      'Residential development websites','Before requesting a quote, see',
      'architectural visualisation services and project workflow']) {
    assert(ctx.window.I18N_DICT[lang][phrase], 'missing pricing translation: ' + lang + ' / ' + phrase);
  }
}
for(const lang of ['de','cs','fr']){
  assert(ctx.window.I18N_DICT[lang][compactQuestion],
    'localized scope FAQ question required: '+lang);
  assert(ctx.window.I18N_DICT[lang]['A compact, image-led architecture portfolio with responsive design, up to six simple pages and basic project editing. The exact scope depends on the available content and project needs. Larger archives, extra languages and special integrations are quoted separately.'],
    'localized scope FAQ answer required: '+lang);
  assert(ctx.window.I18N_DICT[lang]['Clear price.']);
  assert(ctx.window.I18N_DICT[lang]['Tailored quote'],'localized custom quote on pricing cards');
  assert(ctx.window.I18N_DICT[lang]['A compact portfolio has an accessible starting price; studio and property-development websites are quoted individually. Additional CGI, films, 360° tours and complex integrations are priced separately. All amounts exclude VAT, with a fixed quote after agreeing the scope.'],'localized entry price disclaimer');
  for(const key of ['Stills','Architectural films','360° tours','Interactive 3D'])assert(ctx.window.I18N_DICT[lang][key]);
}
console.log('Pricing layout, prices, localization and simplification checks passed.');