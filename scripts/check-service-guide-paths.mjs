import fs from 'node:fs';
import assert from 'node:assert/strict';

// Commercial service pages should link to genuinely relevant editorial help,
// with matching language and no new footer language-navigation clutter.
const routes = [
  {
    file: 'weby-pro-architekty.html', lang: 'cs', section: 'resources-cs',
    targets: [
      'kolik-stoji-web-pro-architekta.html',
      'zadani-webu-pro-architektonicky-atelier.html',
      'redesign-webu-architektonickeho-atelieru.html'
    ]
  },
  {
    file: 'websites-for-architects.html', lang: 'en', section: 'resources-en',
    targets: [
      'architecture-studio-website-cost-scope-guide.html',
      'architecture-website-project-brief-template.html',
      'architecture-project-case-study-website-template.html',
      'cms-for-architecture-portfolio-website.html',
      'architecture-website-and-visualisation-partner-guide.html'
    ]
  },
  {
    file: 'webdesign-fuer-architekten.html', lang: 'de', section: 'resources-de',
    targets: [
      'website-kosten-architekturbuero.html',
      'website-briefing-architekturbuero-angebot-checkliste.html',
      'architekturbuero-website-relaunch-checkliste.html'
    ]
  }
];

for (const {file,lang,section,targets} of routes) {
  const html = fs.readFileSync(file, 'utf8');
  assert(html.includes('<html lang="' + lang + '">'), file + ': correct language');
  const start = '<section class="wrap section seo-guidance" aria-labelledby="' + section + '">';
  assert(html.includes(start), file + ': editorial guidance section');
  const from = html.indexOf(start);
  const to = html.indexOf('</section>', from);
  assert(to > from, file + ': guidance section must close');
  const block = html.slice(from, to);
  const links = [...block.matchAll(/<a href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(links, targets, file + ': only distinct, relevant guide paths');
  assert(from < html.indexOf('class="wrap section seo-faq"'), file + ': resources above FAQ');
  for (const target of targets) {
    assert(fs.existsSync(target), file + ': missing linked guide ' + target);
    const targetHtml = fs.readFileSync(target, 'utf8');
    assert(targetHtml.includes('<html lang="' + lang + '">'), file + ': language mismatch ' + target);
    assert(targetHtml.includes('"@type":"Article"') || targetHtml.includes('"@type": "Article"'), file + ': target not a published Article');
  }
}

// The guide gaining real Google impressions should lead to the actual
// commercial selector service within its first, decision-making section.
const article = fs.readFileSync('interactive-floor-plans-property-development-website.html', 'utf8');
const decision = article.match(/<section id="decision">([\s\S]*?)<\/section>/);
assert(decision, 'interactive floor plan decision section missing');
assert(decision[1].includes('href="interactive-floor-plan-design-real-estate.html"'), 'decision section missing direct service path');
const landing = fs.readFileSync('interactive-floor-plan-design-real-estate.html', 'utf8');
assert(landing.includes('href="interactive-floor-plans-property-development-website.html"'), 'service must explain the decision guide');
assert(fs.existsSync('interactive-floor-plan-design-real-estate.html'), 'service landing missing');

// Google Search Console (2026-11-28 report) shows that the apartment
// selector decision guide is the most visible non-brand article. Its
// decision-making section must point to the complete commercial service,
// not only to a bottom-of-page related links grid.
assert(decision[1].includes('href="property-development-websites-and-visualisations.html"'),
  'floor-plan guide must link to the development service in the decision section');

// These are discoverable service paths, not footer-only or hidden language links.
const serviceHub = fs.readFileSync('services.html', 'utf8');
for (const target of [
  'property-development-websites-and-visualisations.html',
  'architectural-visualisation-services-for-architects.html',
  'architektonicke-vizualizace-pro-architekty.html',
  'architekturvisualisierung-fuer-architekten.html'
]) {
  assert(fs.existsSync(target), 'service page missing: ' + target);
  assert(serviceHub.includes('href="' + target + '"'), 'service hub missing direct link: ' + target);
}
const reviewGuide = fs.readFileSync('architectural-rendering-feedback-revision-checklist.html', 'utf8');
assert(reviewGuide.includes('href="architectural-visualisation-services-for-architects.html"'),
  'rendering review guide must link directly to the rendering service');

// The homepage visualisation card must lead to the relevant service, not
// the films-only page. Static English HTML stays crawlable; i18n switches
// CZ/DE visitors to their genuine localized service landing.
const homepage = fs.readFileSync('index.html','utf8');
assert(homepage.includes('href="architectural-visualisation-services-for-architects.html" data-home-viz-service-link'),
  'homepage visualisation card must link to the rendering service');
assert(homepage.includes('href="films.html"'),
  'films and 360 tours should retain a separate homepage entry');
const homepageI18n = fs.readFileSync('assets/i18n.js','utf8');
for (const localized of [
  'en: "architectural-visualisation-services-for-architects.html"',
  'cs: "architektonicke-vizualizace-pro-architekty.html"',
  'de: "architekturvisualisierung-fuer-architekten.html"',
  'nb: "arkitekturvisualisering-for-arkitekter.html"',
  'fr: "visualisation-architecturale-pour-architectes.html"'
]) assert(homepageI18n.includes(localized), 'missing localized visualisation route ' + localized);

// A visitor evaluating the fictional demos should be able to continue
// directly to real website-service scope, without treating demos as clients.
const workIndex = fs.readFileSync('work.html','utf8');
assert(workIndex.includes('The studios and projects are fictional'),
  'work demo portfolio must retain its clear fictional-project disclaimer');
for (const target of [
  'websites-for-architects.html',
  'property-development-websites-and-visualisations.html'
]) {
  const opening = workIndex.match(/<p class="pagehead__lead">([\s\S]*?)<\/p>/)?.[1] || '';
  assert(opening.includes('href="' + target + '"'),
    'work portfolio must link to real service details: ' + target);
}

// A visitor arriving at the primary language-specific architecture website
// service should reach the matching visualisation offer, not just a gallery.
const visualisationCluster = [
  ['websites-for-architects.html', 'architectural-visualisation-services-for-architects.html'],
  ['weby-pro-architekty.html', 'architektonicke-vizualizace-pro-architekty.html'],
  ['webdesign-fuer-architekten.html', 'architekturvisualisierung-fuer-architekten.html'],
  ['nettsider-for-arkitekter.html', 'arkitekturvisualisering-for-arkitekter.html'],
  ['creation-site-web-pour-architectes.html', 'visualisation-architecturale-pour-architectes.html']
];
for (const [source, target] of visualisationCluster) {
  const page = fs.readFileSync(source, 'utf8');
  const section = page.match(/<section class="wrap section seo-split"><h2>[\s\S]*?<\/h2><div><p>[\s\S]*?<\/p><a class="arrow-link" href="([^"]+)">/);
  assert(section, source + ': visualisation recommendation section missing');
  assert.equal(section[1], target, source + ': visualisation link should lead to the intended service');
  if (target !== 'index.html#visuals') assert(fs.existsSync(target), source + ': linked service must exist');
}
const englishStudio = fs.readFileSync('websites-for-architects.html', 'utf8');
assert(englishStudio.includes('href="property-development-websites-and-visualisations.html"'),
  'EN architecture websites service must link to the complete property-development offering');
assert(englishStudio.includes('href="interactive-floor-plan-design-real-estate.html"'),
  'EN service should retain the standalone apartment selector option');
const czStudio = fs.readFileSync('weby-pro-architekty.html', 'utf8');
const generator = fs.readFileSync('scripts/build-international-seo.mjs', 'utf8');
assert(czStudio.includes('Podívejte se na <a href="architektonicke-vizualizace-pro-architekty.html"'),
  'Czech explanatory FAQ must retain its visualisation service path');
assert(generator.includes('Podívejte se na <a href="architektonicke-vizualizace-pro-architekty.html"'),
  'Czech FAQ service link must be preserved by regeneration');
assert(generator.includes('visualisationLinks[p.lang]'), 'language service destinations must be generated');
assert(generator.includes('href="property-development-websites-and-visualisations.html"'),
  'English developer service link must be preserved by regeneration');

console.log('Commercial service-to-guide paths are relevant, reciprocal and locale-correct.');
