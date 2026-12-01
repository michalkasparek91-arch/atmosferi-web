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
      const {entity,geometry,routablePoint} = JSON.parse(element.getAttribute('data-entity'));
      if (!entity?.id?.startsWith('ypid:') || !entity.title) continue;
      first ??= element;
      const text=(value,max=500)=>typeof value==='string'?value.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,max)||undefined:undefined;
      const link=element.querySelector('a[href^="mailto:" i]')?.getAttribute('href');
      const listedMail=element.querySelector('[itemprop="email"]');
      const rawEmail=text(entity.email || entity.emailAddress || link || listedMail?.getAttribute('content') || listedMail?.textContent,320)?.replace(/^mailto:/i,'').split('?')[0];
      const email=rawEmail && /^[^\s@<>;,]+@[^\s@<>;,]+\.[a-z]{2,}$/i.test(rawEmail)?rawEmail:undefined;
      const point=(v,max)=>Number.isFinite(v) && Math.abs(v)<=max?v:undefined;
      const listedDescription=element.querySelector('[itemprop="description"]');
      cards.push({id:entity.id,name:text(entity.title,180),address:text(entity.address),
        phone:text(entity.phone || element.querySelector('a[href^="tel:" i]')?.getAttribute('href')?.slice(4),80),
        website:text(entity.website || entity.websiteUrl,2048),email,
        category:text(entity.primaryCategoryName,160),description:text(entity.description || entity.businessDescription ||
          listedDescription?.getAttribute('content') || listedDescription?.textContent),
        latitude:point(geometry?.y ?? routablePoint?.latitude,90),longitude:point(geometry?.x ?? routablePoint?.longitude,180),
        hours:text(entity.openHoursText),reviews:text(entity.reviewsText,160)});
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
      await page.goto(url.href, {waitUntil:'commit',timeout:45000});
      await page.waitForSelector('[data-entity*="ypid:"]',{state:'attached',timeout:35000});
      sample = () => page.evaluate(readListings);
    }
    const seen = new Map();
    let idle = 0, first = 0, repeatedNext = 0;
    for (let pass=1; pass<=limit; pass++) {
      if (!enabled()) return {status:'paused',count:seen.size,first,passes:pass-1};
      const {cards,moved,clicked} = await sample();
      const fresh = cards.filter(c=>!seen.has(c.id));
      const changed=[];
      for (const card of cards) {
        const signature=JSON.stringify(card);
        if (seen.get(card.id)!==signature) changed.push(card);
        seen.set(card.id,signature);
      }
      if (changed.length) await save(changed);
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

