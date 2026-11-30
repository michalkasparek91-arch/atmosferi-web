/* Atmosferi: first-party editorial-to-enquiry path across generic service hubs.
 * Only coarse, allowlisted editorial topic codes travel via same-origin links.
 * No cookies, local storage, referrer capture, analytics requests or pageviews. */
(function () {
  'use strict';
  var ALLOWED = /^(guide_(article|digital|visualisation|development|technical)|guides_(hub|digital|visualisation|development|technical))$/;
  var hubPages = new Set(['services.html', 'pricing.html', 'websites.html', 'films.html']);
  var destinations = new Set([
    'services.html', 'pricing.html', 'websites.html', 'films.html',
    'start.html', 'contact.html',
    'websites-for-architects.html', 'weby-pro-architekty.html',
    'webdesign-fuer-architekten.html', 'nettsider-for-arkitekter.html', 'creation-site-web-pour-architectes.html',
    'architectural-visualisation-services-for-architects.html',
    'architektonicke-vizualizace-pro-architekty.html',
    'architekturvisualisierung-fuer-architekten.html', 'arkitekturvisualisering-for-arkitekter.html', 'visualisation-architecturale-pour-architectes.html',
    'property-development-websites-and-visualisations.html',
    'projektwebsite-bautraeger-3d-visualisierung.html', 'web-pro-developersky-projekt.html', 'site-web-programme-immobilier.html', 'nettsider-for-boligprosjekter.html',
    'interactive-floor-plan-design-real-estate.html'
  ]);

  function carryEditorialSource() {
    var currentFile = location.pathname.split('/').pop();
    if (!hubPages.has(currentFile)) return;
    var via = new URLSearchParams(location.search).get('via') || '';
    if (!ALLOWED.test(via)) return;
    document.querySelectorAll('a[href]').forEach(function (link) {
      var href = link.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      var url;
      try { url = new URL(href, location.href); } catch (_) { return; }
      if (url.origin !== location.origin) return;
      if (!destinations.has(url.pathname.split('/').pop())) return;
      // Preserve service, language and form-preselection parameters.
      url.searchParams.set('via', via);
      link.href = url.pathname + url.search + url.hash;
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', carryEditorialSource);
  } else {
    carryEditorialSource();
  }
})();
