/* ===========================================================================
   ATMOSFERI — i18n.js
   Lightweight, no-build translation layer. Walks text nodes + a few
   attributes, swaps EN → DE/CS from a shared dictionary (i18n-dict.js),
   persists the choice, updates <html lang>, and re-translates dynamically
   added content (pricing composer, forms) via a MutationObserver.
   English is the source of truth; missing strings simply stay English.
   =========================================================================== */
(function () {
  "use strict";
  // Pages list the languages they are translated into: <html data-i18n-langs="en,de,cs,fr">.
  var LANGS = (document.documentElement.getAttribute("data-i18n-langs") || "en,de,cs")
    .toLowerCase().split(",").map(function (l) { return l.trim(); }).filter(Boolean);
  var KEY = "atmosferi-lang";
  var DICT = window.I18N_DICT || { de: {}, cs: {} };
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, CODE: 1, PRE: 1 };
  var items = [];
  // Pages written in another language declare it: <html data-i18n-source="cs">.
  // That language is then the untranslated original; the others come from the dictionary.
  var SOURCE = (document.documentElement.getAttribute("data-i18n-source") || "en").toLowerCase();
  if (LANGS.indexOf(SOURCE) < 0) SOURCE = "en";
  var current = SOURCE;

  function norm(s) { return s.replace(/\s+/g, " ").trim(); }
  function isTranslatable(k) { return k && !/^[\d\s\W]+$/.test(k); }

  function collect(root) {
    (function walk(node) {
      if (node.nodeType === 3) {
        var k = norm(node.nodeValue);
        if (isTranslatable(k)) items.push({ t: "text", node: node, orig: node.nodeValue, norm: k });
        return;
      }
      if (node.nodeType !== 1) return;
      if (SKIP[node.tagName] || node.hasAttribute("data-no-i18n")) return;
      ["placeholder", "aria-label", "title", "alt"].forEach(function (a) {
        if (node.hasAttribute(a)) {
          var v = node.getAttribute(a);
          if (norm(v)) items.push({ t: "attr", node: node, attr: a, orig: v, norm: norm(v) });
        }
      });
      for (var c = node.firstChild; c; c = c.nextSibling) walk(c);
    })(root);
  }

  function apply(it, lang) {
    var tr = lang === SOURCE ? undefined : (DICT[lang] && DICT[lang][it.norm]);
    if (it.t === "text") {
      if (tr === undefined) { it.node.nodeValue = it.orig; return; }
      var lead = (it.orig.match(/^\s*/) || [""])[0];
      var trail = (it.orig.match(/\s*$/) || [""])[0];
      it.node.nodeValue = lead + tr + trail;
    } else {
      it.node.setAttribute(it.attr, tr === undefined ? it.orig : tr);
    }
  }

  function applyAll(lang) {
    for (var i = 0; i < items.length; i++) apply(items[i], lang);
    document.documentElement.setAttribute("lang", lang);
  }

  /* ---- language switcher UI (globe dropdown) ---- */
  function injectStyle() {
    if (document.getElementById("i18nsw-style")) return;
    var s = document.createElement("style");
    s.id = "i18nsw-style";
    s.textContent =
      ".i18nsw{position:relative;display:inline-flex;align-items:center;margin-left:18px;flex:none;color:var(--ink,#16140f);}" +
      ".i18nsw__btn{display:inline-flex;align-items:center;gap:7px;font-family:var(--font-mono,ui-monospace,monospace);font-size:10px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;color:currentColor;opacity:.72;background:none;border:0;padding:6px 4px;cursor:pointer;line-height:1;transition:opacity .25s;}" +
      ".i18nsw__btn:hover{opacity:1;}" +
      ".i18nsw__btn svg{width:15px;height:15px;display:block;}" +
      ".i18nsw__btn .chev{width:9px;height:9px;transition:transform .3s;}" +
      ".i18nsw.open .i18nsw__btn .chev{transform:rotate(180deg);}" +
      ".i18nsw__menu{position:absolute;top:calc(100% + 9px);right:0;min-width:120px;background:var(--canvas,#f4f2ec);border:1px solid var(--line,rgba(22,20,15,.14));box-shadow:0 16px 42px rgba(11,10,8,.15);padding:5px;display:flex;flex-direction:column;gap:1px;opacity:0;visibility:hidden;transform:translateY(-6px);transition:opacity .25s,transform .25s,visibility .25s;z-index:90;}" +
      ".i18nsw.open .i18nsw__menu{opacity:1;visibility:visible;transform:none;}" +
      ".i18nsw__menu button{display:flex;align-items:center;justify-content:space-between;gap:16px;font-family:var(--font-mono,ui-monospace,monospace);font-size:10px;font-weight:500;letter-spacing:.12em;text-transform:uppercase;color:var(--ink,#16140f);opacity:.58;background:none;border:0;padding:9px 11px;cursor:pointer;text-align:left;transition:opacity .2s,background .2s;}" +
      ".i18nsw__menu button:hover{opacity:1;background:var(--canvas-2,rgba(0,0,0,.045));}" +
      ".i18nsw__menu button.on{opacity:1;}" +
      ".i18nsw__menu button.on::after{content:'';width:5px;height:5px;border-radius:50%;background:var(--accent,#a85d3c);flex:none;}" +
      "@media(max-width:720px){.i18nsw{margin-left:10px;}}";
    document.head.appendChild(s);
  }
  var I18N_LABELS = { en: "EN", de: "DE", cs: "CZ", fr: "FR", nb: "NO" };
  var I18N_FULL = { en: "English", de: "Deutsch", cs: "\u010ce\u0161tina", fr: "Fran\u00e7ais", nb: "Norsk bokmål" };
  function makeSwitcher() {
    var el = document.createElement("div");
    el.className = "i18nsw";
    el.setAttribute("data-no-i18n", "");
    el.setAttribute("aria-label", "Language");
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "i18nsw__btn";
    btn.setAttribute("aria-haspopup", "true");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.6 2.7 2.6 15.3 0 18M12 3c-2.6 2.7-2.6 15.3 0 18"/></svg><span class="lbl">' + (I18N_LABELS[current] || "EN") + '</span><svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg>';
    el.appendChild(btn);
    var menu = document.createElement("div");
    menu.className = "i18nsw__menu";
    LANGS.forEach(function (l) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-lang", l);
      b.textContent = I18N_FULL[l] || l.toUpperCase();
      menu.appendChild(b);
    });
    el.appendChild(menu);
    return el;
  }
  function injectSwitchers() {
    injectStyle();
    var anchors = document.querySelectorAll(".swx");
    if (anchors.length) {
      anchors.forEach(function (swx) { swx.parentNode.insertBefore(makeSwitcher(), swx); });
    } else {
      var host = document.querySelector("header .nav__in, header nav, header");
      if (host) host.appendChild(makeSwitcher());
    }
  }
  function updateSwitchers() {
    document.querySelectorAll(".i18nsw").forEach(function (sw) {
      var lbl = sw.querySelector(".i18nsw__btn .lbl");
      if (lbl) lbl.textContent = I18N_LABELS[current] || current.toUpperCase();
      sw.querySelectorAll(".i18nsw__menu button").forEach(function (b) {
        b.classList.toggle("on", b.getAttribute("data-lang") === current);
      });
    });
  }


  // The homepage footer contains indexable static language-page links, but only
  // the selected language's page should be visible to visitors.
  // Do not label translated ?lang= variants as SEO hreflang alternates.
  function syncHomepageFooter(lang) {
    var agency = document.querySelector("[data-footer-agencies]");
    if (!agency) return;
    var labels = {
      en: { agency: "For agencies", guides: "All guides ↗" },
      cs: { agency: "Pro agentury", guides: "Všechny návody ↗" },
      de: { agency: "Für Agenturen", guides: "Alle Ratgeber ↗" },
      fr: { agency: "Pour les agences", guides: "Tous les guides ↗" }
    };
    var copy = labels[lang] || labels.en;
    agency.textContent = copy.agency;
    agency.setAttribute("href", "/for-agencies?lang=" + lang);

    // Price comparisons must lead to the relevant published service language.
    // Keep an English static href in HTML so crawlers and visitors without JS
    // always have a valid target. No unpublished CZ/FR development page is assumed.
    var pricingServiceRoutes = {
      studio: {
        en: "websites-for-architects.html",
        cs: "weby-pro-architekty.html",
        de: "webdesign-fuer-architekten.html",
        nb: "nettsider-for-arkitekter.html",
        fr: "creation-site-web-pour-architectes.html"
      },
      development: {
        en: "property-development-websites-and-visualisations.html",
        de: "projektwebsite-bautraeger-3d-visualisierung.html",
        cs: "web-pro-developersky-projekt.html",
        nb: "nettsider-for-boligprosjekter.html",
        fr: "site-web-programme-immobilier.html"
      },
      visualisation: {
        en: "architectural-visualisation-services-for-architects.html",
        cs: "architektonicke-vizualizace-pro-architekty.html",
        de: "architekturvisualisierung-fuer-architekten.html",
        nb: "arkitekturvisualisering-for-arkitekter.html",
        fr: "visualisation-architecturale-pour-architectes.html"
      }
    };
    document.querySelectorAll("[data-pricing-service]").forEach(function (link) {
      var service = link.getAttribute("data-pricing-service");
      var destinations = pricingServiceRoutes[service];
      if (!destinations) return;
      var destinationLang = destinations[lang] ? lang : "en";
      link.setAttribute("href", destinations[destinationLang]);
      link.setAttribute("hreflang", destinationLang);
    });

    // Keep the homepage visualisation CTA aligned with the selected language.
    // English remains the static, crawlable default; all five locales have a service page.
    var visualService = document.querySelector("[data-home-viz-service-link]");
    if (visualService) {
      var serviceRoutes = {
        en: "architectural-visualisation-services-for-architects.html",
        cs: "architektonicke-vizualizace-pro-architekty.html",
        de: "architekturvisualisierung-fuer-architekten.html",
        nb: "arkitekturvisualisering-for-arkitekter.html",
        fr: "visualisation-architecturale-pour-architectes.html"
      };
      visualService.setAttribute("href", serviceRoutes[lang] || serviceRoutes.en);
    }

    var hasGuides = false;
    document.querySelectorAll("[data-footer-seo-lang]").forEach(function (link) {
      var visible = link.getAttribute("data-footer-seo-lang") === lang;
      link.hidden = !visible;
      link.style.display = visible ? "" : "none";
      if (visible) hasGuides = true;
    });
    var guides = document.querySelector("[data-footer-guides]");
    if (guides) {
      guides.hidden = lang === "fr";
      guides.style.display = lang === "fr" ? "none" : "";
      guides.textContent = copy.guides;
      guides.setAttribute("href", "/guides?lang=" + lang);
    }
    // French has service pages, but not a localized editorial directory yet.
    var nav = document.querySelector("[data-footer-guides-nav]");
    if (nav) {
      nav.hidden = !hasGuides;
      nav.style.display = hasGuides ? "" : "none";
    }
  }

  // Keep the selected UI language when a visitor enters either enquiry form.
  // Change only same-origin links; preserve service, offer and referral parameters.
  // This is local link rewriting, not pageview tracking.
  function syncInquiryLinks(lang) {
    document.querySelectorAll('a[href]').forEach(function (link) {
      var href = link.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
      var url;
      try { url = new URL(href, window.location.href); } catch (_) { return; }
      if (url.origin !== window.location.origin) return;
      var file = url.pathname.split('/').pop();
      if (file !== 'start.html' && file !== 'contact.html') return;
      url.searchParams.set('lang', lang);
      link.setAttribute('href', url.pathname + url.search + url.hash);
    });
  }

  // Only an explicit choice is remembered; opening a page never overwrites it,
  // so each page falls back to its own language until the visitor picks one.
  function setLang(lang, remember) {
    if (LANGS.indexOf(lang) < 0) lang = SOURCE;
    current = lang;
    if (remember) { try { localStorage.setItem(KEY, lang); } catch (e) {} }
    applyAll(lang);
    syncHomepageFooter(lang);
    syncInquiryLinks(lang);
    updateSwitchers();
  }
  window.atmosferiSetLang = function (lang) { setLang(lang, true); };

  document.addEventListener("click", function (e) {
    var trigger = e.target.closest && e.target.closest(".i18nsw__btn");
    if (trigger) {
      e.preventDefault();
      var sw = trigger.closest(".i18nsw");
      var willOpen = !sw.classList.contains("open");
      document.querySelectorAll(".i18nsw.open").forEach(function (o) { o.classList.remove("open"); });
      if (willOpen) sw.classList.add("open");
      trigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
      return;
    }
    var b = e.target.closest && e.target.closest(".i18nsw__menu button");
    if (b) {
      e.preventDefault();
      setLang(b.getAttribute("data-lang"), true);
    }
    document.querySelectorAll(".i18nsw.open").forEach(function (o) {
      o.classList.remove("open");
      var t = o.querySelector(".i18nsw__btn"); if (t) t.setAttribute("aria-expanded", "false");
    });
  });

  /* ---- boot ---- */
  function boot() {
    collect(document.body);
    injectSwitchers();
    var saved = SOURCE;
    try { saved = localStorage.getItem(KEY) || SOURCE; } catch (e) {}
    // URL ?lang= / #lang= overrides stored choice (for language-specific shared links)
    var urlLang = null;
    try {
      var qs = new URLSearchParams(window.location.search);
      urlLang = qs.get("lang");
      if (!urlLang && /^#(en|de|cs|fr|nb)$/.test(window.location.hash)) urlLang = window.location.hash.slice(1);
    } catch (e) {}
    if (urlLang && LANGS.indexOf(urlLang) >= 0) saved = urlLang;
    setLang(saved);

    var mo = new MutationObserver(function (muts) {
      var start = items.length;
      muts.forEach(function (m) {
        for (var i = 0; i < m.addedNodes.length; i++) {
          var nd = m.addedNodes[i];
          if (nd.nodeType === 3) {
            var k = norm(nd.nodeValue);
            if (isTranslatable(k)) items.push({ t: "text", node: nd, orig: nd.nodeValue, norm: k });
          } else if (nd.nodeType === 1 && !nd.hasAttribute("data-no-i18n") && !SKIP[nd.tagName]) {
            collect(nd);
          }
        }
      });
      if (current !== SOURCE) for (var j = start; j < items.length; j++) apply(items[j], current);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
