import {setTimeout as delay} from 'node:timers/promises';

let browser;
export async function closeMapBrowser() {
  const current = browser;
  browser = undefined;
  await current?.close();
}

// This runs in the results page. Only interact with the business listing panel.
export function readListings() {
  const cards = [];
  let first;
  for (const element of document.querySelectorAll('[data-entity]')) {
    try {
      const {entity} = JSON.parse(element.getAttribute('data-entity'));
      if (!entity?.id?.startsWith('ypid:') || !entity.title) continue;
      first ??= element;
      cards.push({id:entity.id,name:entity.title,address:entity.address,phone:entity.phone,
        website:entity.website || entity.websiteUrl});
    } catch { /* A partially rendered card may become readable on the next pass. */ }
  }
  if (!first) return {cards, moved:false};
  let panel = first.parentElement;
  while (panel && panel !== document.body && !(panel.scrollHeight > panel.clientHeight + 3 &&
    /auto|scroll|overlay/.test(getComputedStyle(panel).overflowY))) panel = panel.parentElement;
  if (!panel || panel === document.body) panel = first.closest('.b_lstcards,ol,[role=list]');
  if (!panel) return {cards,moved:false};
  const before = panel.scrollTop;
  panel.scrollTop += Math.max(250, panel.clientHeight * .85);
  if (panel.scrollTop > before + 1) return {cards,moved:true};
  const next = [...panel.querySelectorAll('button,a,[role=button]')].find(el =>
    !el.disabled && el.getAttribute('aria-disabled') !== 'true' && el.getClientRects().length &&
    (el.rel === 'next' || /^(?:show more(?: results)?|more results|next(?: page)?|weitere (?:ergebnisse|einträge)(?: anzeigen)?|mehr (?:anzeigen|ergebnisse)|nächste seite|další výsledky|plus de résultats)$/i.test(
      (el.getAttribute('aria-label') || el.textContent || '').trim())));
  if (next) next.click();
  return {cards,moved:false,clicked:Boolean(next)};
}

export async function scanMap(url, {save, enabled=()=>true, limit=100, sample, wait=delay}={}) {
  let page;
  try {
    if (!sample) {
      if (!browser?.isConnected()) {
        const {chromium} = await import('playwright-core');
        browser = await chromium.launch({channel:'chrome',headless:true,timeout:30000});
      }
      page = await browser.newPage({viewport:{width:1280,height:850}});
      await page.goto(url.href, {waitUntil:'domcontentloaded',timeout:45000});
      await page.waitForSelector('[data-entity*="ypid:"]',{state:'attached',timeout:20000});
      sample = () => page.evaluate(readListings);
    }
    const seen = new Set();
    let idle = 0, first = 0, repeatedNext = 0;
    for (let pass=1; pass<=limit; pass++) {
      if (!enabled()) return {status:'paused',count:seen.size,first,passes:pass-1};
      const {cards,moved,clicked} = await sample();
      const fresh = cards.filter(c=>!seen.has(c.id));
      if (fresh.length) await save(fresh);
      for (const c of fresh) seen.add(c.id);
      if (pass===1) first=seen.size;
      if (fresh.length) repeatedNext=0;
      if (clicked) repeatedNext++;
      idle = fresh.length || moved || clicked || !cards.length ? 0 : idle+1;
      if (idle>=4) return {status:'stable',count:seen.size,first,passes:pass};
      if (repeatedNext>=4) return {status:'limited',count:seen.size,first,passes:pass};
      await wait(moved?250:clicked?1400:1000);
    }
    return {status:'limited',count:seen.size,first,passes:limit};
  } finally { await page?.close().catch(()=>{}); }
}

