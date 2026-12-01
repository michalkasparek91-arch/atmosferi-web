/* ==========================================================================
   ATMOSFERI — site.js
   Colour toggle (persisted), mobile menu, choice groups, contact form.
   All behaviour is progressive: the site is fully readable without JS.
   ========================================================================== */
(function () {
  'use strict';

  var STORE_KEY = 'atmos-color';

  /* ---- Colour toggle ------------------------------------------------ */
  function readColor() {
    try { return localStorage.getItem(STORE_KEY) === 'on'; } catch (e) { return false; }
  }
  function writeColor(on) {
    try { localStorage.setItem(STORE_KEY, on ? 'on' : 'off'); } catch (e) {}
  }
  function applyColor(on) {
    document.body.classList.toggle('color-on', on);
    var toggles = document.querySelectorAll('.toggle');
    for (var i = 0; i < toggles.length; i++) {
      toggles[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function initColor() {
    // index-print forces colour on via the .color-on body class — respect it.
    var forced = document.body.classList.contains('color-on');
    var on = forced || readColor();
    applyColor(on);

    var toggles = document.querySelectorAll('.toggle');
    for (var i = 0; i < toggles.length; i++) {
      toggles[i].addEventListener('click', function () {
        var next = !document.body.classList.contains('color-on');
        applyColor(next);
        writeColor(next);
      });
    }
  }

  /* ---- Mobile menu -------------------------------------------------- */
  function initMenu() {
    var nav = document.querySelector('.nav');
    var burger = document.querySelector('.nav__burger');
    if (!nav || !burger) return;

    burger.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) requestAnimationFrame(function () { window.dispatchEvent(new Event('resize')); });
    });

    // Close the menu when a link inside the mobile drawer is followed.
    var mobile = nav.querySelector('.nav__mobile');
    if (mobile) {
      mobile.addEventListener('click', function (e) {
        if (e.target.closest('a')) {
          nav.classList.remove('is-open');
          burger.setAttribute('aria-expanded', 'false');
        }
      });
    }
  }

  /* ---- Single-select choice groups (contact) ------------------------ */
  function initChoices() {
    var groups = document.querySelectorAll('[data-choice-group]');
    for (var g = 0; g < groups.length; g++) {
      (function (group) {
        var name = group.getAttribute('data-choice-group');
        var hidden = document.querySelector('input[type="hidden"][name="' +
          (name === 'project-type' ? 'project_type' : name) + '"]');
        group.addEventListener('click', function (e) {
          var btn = e.target.closest('.choice');
          if (!btn) return;
          var buttons = group.querySelectorAll('.choice');
          var alreadyOn = btn.getAttribute('aria-pressed') === 'true';
          for (var i = 0; i < buttons.length; i++) {
            buttons[i].setAttribute('aria-pressed', 'false');
          }
          if (!alreadyOn) {
            btn.setAttribute('aria-pressed', 'true');
            if (hidden) hidden.value = btn.textContent.trim();
          } else if (hidden) {
            hidden.value = '';
          }
        });
      })(groups[g]);
    }
  }

  // Contact form choice labels can be translated, so classify only by stable data.
  function contactEnquirySource(visualSelected, hasSelectedType, from) {
    return visualSelected || (!hasSelectedType && from === 'viz') ? 'visuals-contact' : 'websites-contact';
  }

  /* ---- First-party, consent-free enquiry attribution -----------------
   * No analytics request, cookie, storage or raw referrer. Only a fixed
   * category code is carried via same-origin links and included when a
   * person actually submits a form.
   * ------------------------------------------------------------------- */
  var GUIDE_VIA = /^(guide_(article|digital|visualisation|development|technical)|guides_(hub|digital|visualisation|development|technical))$/;
  function referralCode() {
    var candidate = new URLSearchParams(location.search).get('via') || '';
    return GUIDE_VIA.test(candidate) ? candidate : '';
  }
  function editorialArticle() {
    return Array.from(document.querySelectorAll('script[type="application/ld+json"]')).some(function (script) {
      try {
        var data = JSON.parse(script.textContent || '');
        var nodes = Array.isArray(data['@graph']) ? data['@graph'] : [data];
        return nodes.some(function (node) {
          var kinds = [].concat(node['@type'] || []);
          return kinds.includes('Article');
        });
      } catch (_) { return false; }
    });
  }
  // Mirrors the four topic groups in scripts/build-guides.mjs. A regression
  // test checks every published Article against the generated guide archive.
  // Only the broad topic is carried; never the full article URL or title.
  function articleTopic(file) {
    if (file === 'architectural-cgi-for-interior-designers.html') return 'guide_visualisation';
    if (/property-development|residential-development|interactive-floor-plans|apartment-|phased-development|public-consultation|developersk/.test(file)) return 'guide_development';
    if (/website|webdesign|webu|weby-|nettside|portfolio|cms-|studio-contact|studio-careers|architekturbuero|architekturleistungen|website-briefing|prepare-architecture-projects/.test(file)) return 'guide_digital';
    if (/rendering-review|rendering-accuracy|facade-|interior-|roof-|balcony-|stair-|staircase-|glazing-|lightwell|site-grading|underground-parking|accessible-parking|accessible-restroom|fire-appliance|permeable-paving|tactile-paving|solar-carport|tree-protection|rain-garden|rainwater-downpipes|bicycle-storage|protective-bollards|loading-bay|parcel-locker|construction-hoarding|acoustic-screen|wayfinding-signage|bird-safe|existing-proposed|flood-resilience|ev-charging|bin-store|brick-bond/.test(file)) return 'guide_technical';
    return 'guide_visualisation';
  }
  function initInquiryAttribution() {
    editorialArticleCache = editorialArticle();
    var currentFile = location.pathname.split('/').pop();
    var via = referralCode() || (editorialArticleCache ? articleTopic(currentFile) : '');
    var commercial = new Set([
      'websites-for-architects.html', 'weby-pro-architekty.html', 'webdesign-fuer-architekten.html', 'nettsider-for-arkitekter.html', 'creation-site-web-pour-architectes.html',
      'architectural-visualisation-services-for-architects.html',
      'architektonicke-vizualizace-pro-architekty.html',
      'architekturvisualisierung-fuer-architekten.html', 'arkitekturvisualisering-for-arkitekter.html', 'visualisation-architecturale-pour-architectes.html',
      'property-development-websites-and-visualisations.html',
      'projektwebsite-bautraeger-3d-visualisierung.html',
      'web-pro-developersky-projekt.html', 'site-web-programme-immobilier.html', 'nettsider-for-boligprosjekter.html',
      'interactive-floor-plan-design-real-estate.html'
    ]);
    var visualPages = new Set([
      'architectural-visualisation-services-for-architects.html',
      'architektonicke-vizualizace-pro-architekty.html',
      'architekturvisualisierung-fuer-architekten.html', 'arkitekturvisualisering-for-arkitekter.html', 'visualisation-architecturale-pour-architectes.html'
    ]);
    // Editorial visitors may choose a general hub before a specific service.
    // Carry only the allowlisted coarse source through these service hubs.
    var hubs = new Set(['services.html', 'pricing.html', 'websites.html', 'films.html']);
    document.querySelectorAll('a[href]').forEach(function (link) {
      var href = link.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      var url;
      try { url = new URL(href, location.href); } catch (_) { return; }
      if (url.origin !== location.origin) return;
      var target = url.pathname.split('/').pop();
      var isInquiry = target === 'start.html' || target === 'contact.html';
      var fromArticle = editorialArticleCache && (commercial.has(target) || hubs.has(target));
      var throughHub = via && hubs.has(target);
      if (!isInquiry && !fromArticle && !throughHub) return;
      if (via) url.searchParams.set('via', via);
      if (target === 'start.html' && visualPages.has(currentFile) && !url.searchParams.has('from')) {
        url.searchParams.set('from', 'viz');
      }
      link.href = url.pathname + url.search + url.hash;
    });
  }
  var editorialArticleCache = false;
  /* ---- Contact form: real server submission ------------------------ */
  function initForm() {
    var form = document.getElementById('contact-form');
    if (!form) return;
    var status = form.querySelector('.form-status');
    var email = form.querySelector('#c-email');
    var submit = form.querySelector('[type="submit"]');
    var originalLabel = submit ? submit.innerHTML : '';
    var startedAt = Date.now();
    var busy = false;
    var alreadySaved = false;
    var submissionId = typeof AtmosferiInquiry.requestId === 'function'
      ? AtmosferiInquiry.requestId() : null;

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy || alreadySaved) return;
      var address = (email && email.value || '').trim();
      var msg = (form.querySelector('#c-message').value || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || msg.length < 10) {
        status.textContent = AtmosferiInquiry.t('invalid');
        status.className = 'form-status is-error';
        (!address ? email : form.querySelector('#c-message')).focus();
        return;
      }
      busy = true;
      if (submit) { submit.disabled = true; submit.textContent = AtmosferiInquiry.t('sending'); }
      if (status) status.textContent = '';
      var projectType = form.querySelector('[name="project_type"]').value;
      var visualSelected = !!form.querySelector('[data-choice-group="project-type"] .choice[data-service="viz"][aria-pressed="true"]');
      var from = new URLSearchParams(location.search).get('from') || '';
      var payload = {
        source: contactEnquirySource(visualSelected, !!projectType, from), submission_id: submissionId || undefined, name: form.querySelector('#c-name').value.trim(),
        email: address, message: msg, project_type: projectType,
        budget: '', website: form.querySelector('[name="website"]').value,
        started_at: startedAt,
        details: { language: document.documentElement.lang || 'en', page: location.pathname, via: referralCode() || undefined }
      };
      try {
        await AtmosferiInquiry.send(payload);
        status.textContent = AtmosferiInquiry.t('success');
        status.className = 'form-status is-ok';
        form.reset();
        form.querySelectorAll('.choice[aria-pressed="true"]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
        form.querySelectorAll('input[type="hidden"]').forEach(function (input) { input.value = ''; });
        // This form remains usable after success. A new enquiry needs a new
        // UUID; only retries of the same unfinished submission reuse the old one.
        submissionId = typeof AtmosferiInquiry.requestId === 'function'
          ? AtmosferiInquiry.requestId() : null;
        startedAt = Date.now();
      } catch (err) {
        // A saved enquiry with a failed email notification must not be sent twice.
        alreadySaved = !!err && err.kind === 'saved';
        status.textContent = AtmosferiInquiry.t(alreadySaved ? 'saved' : (err.kind || 'error'));
        status.className = alreadySaved ? 'form-status is-saved' : 'form-status is-error';
      } finally {
        busy = false;
        if (submit) { submit.disabled = alreadySaved; submit.innerHTML = originalLabel; }
      }
    });
  }

  /* ---- Site switcher (sliding knob) --------------------------------- */
  function initSwitcher() {
    function place(sw, seg) {
      var k = sw.querySelector('.swx__knob');
      if (!k || !seg) return;
      k.style.left = seg.offsetLeft + 'px';
      k.style.width = seg.offsetWidth + 'px';
    }
    function rest(sw) { place(sw, sw.querySelector('.swx__seg.is-on')); }
    var sws = document.querySelectorAll('.swx');
    for (var i = 0; i < sws.length; i++) {
      (function (sw) {
        rest(sw);
        var segs = sw.querySelectorAll('.swx__seg');
        for (var j = 0; j < segs.length; j++) {
          segs[j].addEventListener('mouseenter', (function (s) { return function () { place(sw, s); }; })(segs[j]));
        }
        sw.addEventListener('mouseleave', function () { rest(sw); });
      })(sws[i]);
    }
    window.addEventListener('resize', function () { for (var k = 0; k < sws.length; k++) rest(sws[k]); });
    window.addEventListener('load', function () { for (var k = 0; k < sws.length; k++) rest(sws[k]); });
  }

  /* ---- Boot --------------------------------------------------------- */
  function boot() {
    initColor();
    initMenu();
    initChoices();
    initInquiryAttribution();
    initForm();
    initSwitcher();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
