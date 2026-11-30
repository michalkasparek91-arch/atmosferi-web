import { lookup } from 'node:dns/promises';
import { request as httpRequest, Agent as HttpAgent } from 'node:http';
import { request as httpsRequest, Agent as HttpsAgent } from 'node:https';
import { createGunzip, createBrotliDecompress } from 'node:zlib';
import { BlockList, isIP } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { classifyLeadTerm } from './business-lead-taxonomy.mjs';
import { cityAliasesByCountry } from './business-lead-markets.mjs';
import { parseContactPage } from './contact-page-pool.mjs';

const agent = 'AtmosferiLeadFinder';
const blocked = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(address, bits);
const ignoredDomains = new Set([
  'bing.com', 'microsoft.com', 'seznam.cz', 'facebook.com', 'instagram.com', 'linkedin.com', 'youtube.com',
  'wikipedia.org', 'firmy.cz', 'mapy.cz', 'mapy.com', 'clutch.co', 'goodfirms.co', 'designrush.com',
  'archdaily.com', 'archiweb.cz', 'zivefirmy.cz', 'najisto.centrum.cz', 'idatabaze.cz', 'azet.sk',
  'developerske-projekty.cz', 'developerske-projekty-praha.cz', 'rightmove.co.uk',
  'agenturtipp.de', 'omr.com', 'influencermarketinghub.com', 'werkenntdenbesten.de', '11880.com', 'gelbeseiten.de',
  'dastelefonbuch.de', 'agenturmatching.de', 'agentur.de', 'agentur-matching.de',
  'fiabci.de', 'fiabci.org',
]);

export function websiteUrl(value, base) {
  try {
    const url = new URL(value, base);
    const hostname = url.hostname.replace(/\.$/, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port ||
        !hostname.includes('.') || isIP(hostname) || /(?:^|\.)(?:google|sortlist|yelp)\.[a-z.]+$/.test(hostname)) return null;
    const labels = hostname.split('.');
    if (labels.some((_, index) => ignoredDomains.has(labels.slice(index).join('.')))) return null;
    url.hostname = hostname;
    url.hash = '';
    return url;
  } catch { return null; }
}

export function hostKey(url) {
  return url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', auml:'ä', ouml:'ö', uuml:'ü', szlig:'ß', commat: '@', period: '.', ndash: '–', mdash: '—', hellip: '…' };
function decode(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (!entity.startsWith('#')) return entities[entity.toLowerCase()] ?? match;
    const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}
const plain = (html) => decode(html.replace(/<\/?(?:b|strong|em|span)\b[^>]*>/gi, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/(?:^|\s)([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
  .map(([, name, double, single, bare]) => [name.toLowerCase(), decode(double ?? single ?? bare)]));

export function bingResults(xml) {
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, item]) => ({
    url: decode(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1]?.trim() ?? ''),
    title: plain(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? ''),
    snippet: plain(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? ''),
  }));
}

export function bingWebPage(html, requestUrl) {
  const results = [];
  for (const [, body] of html.matchAll(/<li\b[^>]*\bclass=["'][^"']*\bb_algo\b[^"']*["'][^>]*>([\s\S]*?)(?=<\/li>|<li\b|$)/gi)) {
    const heading = body.match(/<h2\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    if (!heading) continue;
    try {
      let url = new URL(attrs(heading[1]).href, requestUrl);
      if (url.origin === requestUrl.origin && url.pathname === '/ck/a') {
        const encoded = url.searchParams.get('u');
        if (!encoded?.startsWith('a1')) continue;
        url = new URL(Buffer.from(encoded.slice(2), 'base64url').toString('utf8'));
      }
      if (url.protocol === 'https:' || url.protocol === 'http:') results.push({url:url.href,title:plain(heading[2])});
    } catch { continue; }
  }
  if (!results.length && !/<li\b[^>]*class=["'][^"']*\bb_no\b/i.test(html))
    throw new Error('Bing nevrátil rozpoznatelnou stránku výsledků.');
  const next = [...html.matchAll(/<a\b[^>]*>/gi)].map(([tag]) => attrs(tag)).find(a => a.class?.split(/\s+/).includes('sb_pagN'));
  let nextCursor = null;
  if (next) {
    const link = new URL(next.href, requestUrl);
    const first = Number(link.searchParams.get('first'));
    if (link.origin !== requestUrl.origin || link.pathname !== '/search' ||
        link.searchParams.get('q') !== requestUrl.searchParams.get('q') || !Number.isSafeInteger(first) ||
        first <= Number(requestUrl.searchParams.get('first') || 1)) throw new Error('Bing vrátil neplatné pokračování výsledků.');
    nextCursor = 'first:' + first;
  }
  return { results, nextCursor };
}

export function seznamResults(html) {
  const results = [];
  for (const [, attributes, label] of html.matchAll(/<a\b([^>]*\bdata-e-a\s*=\s*["']heading["'][^>]*)>([\s\S]*?)<\/a>/gi)) {
    const link = attrs(attributes);
    // Organic results show the full destination URL in the heading tooltip.
    if (!/^Přejít na: https?:\/\//i.test(link.title ?? '') || !link.href) continue;
    results.push({ url: link.href, title: plain(label) });
  }
  return results;
}

export function seznamNextPage(html, currentUrl) {
  const current = new URL(currentUrl);
  const start = Number(current.searchParams.get('from') ?? 0);
  let hasNext = false;
  for (const [tag] of html.matchAll(/<a\b[^>]*\bdata-e-a\s*=\s*["']next["'][^>]*>/gi)) {
    hasNext = true;
    const href = attrs(tag).href;
    if (!href) continue;
    let next;
    try { next = new URL(href, current); } catch { continue; }
    const offset = Number(next.searchParams.get('from'));
    // Seznam can split a compound word and lowercase the query in its next link.
    // Keep the original spelling and quotes on every stored cursor.
    const normalizeQuery=value=>value?.normalize('NFC').toLowerCase().replace(/\s+/g,'');
    const original=current.searchParams.get('q');
    if(original && normalizeQuery(next.searchParams.get('q'))===normalizeQuery(original))
      next.searchParams.set('q',original);
    if (next.origin === 'https://search.seznam.cz' && next.pathname === '/' && !next.username && !next.password &&
        next.searchParams.get('q') === current.searchParams.get('q') && Number.isSafeInteger(offset) && offset > start) {
      return next.href;
    }
  }
  if (hasNext) throw new Error('Seznam nabídl neplatný odkaz na další stránku.');
  if (start===0 && current.origin==='https://search.seznam.cz' && /<button\b[^>]*\bdata-e-b-ae=["']other-results["']/i.test(html)) {
    current.searchParams.set('from','10');
    current.searchParams.set('count','10');
    return current.href;
  }
  return null;
}

function connectionPool(Agent) {
  const pool=new Agent({keepAlive:true,maxSockets:4,maxFreeSockets:1,maxTotalSockets:96,timeout:10000});
  const name=pool.getName.bind(pool);
  pool.getName=options=>name(options)+':'+options.pinnedAddress;
  return pool;
}
const pools={'http:':connectionPool(HttpAgent),'https:':connectionPool(HttpsAgent)};
// Resolve and pin the address for each request, including redirects from unknown sites.
async function requestWebsite(url) {
  const signal = AbortSignal.timeout(6500);
  const records = await lookup(url.hostname, { family: 4, all: true });
  const address = records.find((record) => !blocked.check(record.address))?.address;
  if (!address) return null;
  return new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = request(url, {
      family: 4, agent: pools[url.protocol], pinnedAddress:address, signal,
      lookup: (_host, _options, callback) => callback(null, address, 4),
      headers: { 'User-Agent': `${agent}/1.0 (+https://www.atmosferi.com/)`, Accept: 'text/html, text/plain', 'Accept-Encoding': 'gzip, br' },
    }, (res) => {
      const { statusCode: status, headers } = res;
      if (status !== 200 || !/^(?:text\/|application\/xhtml)/i.test(headers['content-type'] ?? '')) {
        res.destroy();
        resolve({ status, location: headers.location, body: '' });
        return;
      }
      const chunks = [];
      const encoding=String(headers['content-encoding'] || 'identity').toLowerCase();
      const decoder=encoding==='gzip'?createGunzip():encoding==='br'?createBrotliDecompress():null;
      if(!decoder && encoding!=='identity') {res.destroy(); resolve(null); return;}
      const stream=decoder ? res.pipe(decoder) : res;
      const policy=headers['cache-control'] || '';
      const lifetime=policy.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)/i);
      const cacheTtl=headers['set-cookie'] || headers.vary==='*' || /no-store|no-cache|private/i.test(policy) ? 0 :
        Math.max(0,Math.min(43200,lifetime ? Number(lifetime[1]) - Number(headers.age || 0) : 43200))*1000;
      let size = 0;
      function decoded() {
        const charset = (headers['content-type'] ?? '').match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? 'utf-8';
        let decoder;
        try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
        const bytes=Buffer.concat(chunks);
        const text=decoder.decode(bytes);
        if(decoder.encoding==='utf-8' && text.slice(0,-1).includes('\uFFFD') && !/[\u0100-\u017f]/u.test(text) && /\.(cz|sk)$/i.test(url.hostname)){
          return new TextDecoder('windows-1250').decode(bytes);
        }
        return text;
      }
      res.on('error', error=>{decoder?.destroy();reject(error);});
      stream.on('error', error=>{res.destroy();reject(error);});
      stream.on('data', (chunk) => {
        const available = 1_500_000-size;
        chunks.push(chunk.subarray(0,available));
        size += chunk.length;
        if (size > 1_500_000) {
          resolve({status,body:decoded(),truncated:true});
          decoder?.destroy();
          res.destroy();
        }
      });
      stream.on('end', () => {
        resolve({ status, body: decoded(), cacheTtl });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function matchesRobotsRule(path, pattern) {
  if (!pattern) return false;
  const exact = pattern.endsWith('$');
  const [prefix, ...segments] = (exact ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(prefix)) return false;
  if (!segments.length) return !exact || prefix.length === path.length;
  if (exact) {
    const suffix = segments.pop();
    if (!path.endsWith(suffix)) return false;
    path = path.slice(0, path.length - suffix.length);
  }
  let offset = prefix.length;
  if (offset > path.length) return false;
  for (const segment of segments) {
    const index = path.indexOf(segment, offset);
    if (index === -1) return false;
    offset = index + segment.length;
  }
  return true;
}

export function robotsAllows(text, path) {
  const groups = [];
  let group;
  for (const line of text.split(/\r?\n/)) {
    const [, field, value] = line.match(/^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i) ?? [];
    if (!field) continue;
    if (field.toLowerCase() === 'user-agent') {
      if (!group || group.rules.length) groups.push(group = { agents: [], rules: [] });
      group.agents.push(value.trim().toLowerCase());
    } else if (group) group.rules.push({ allow: field.toLowerCase() === 'allow', pattern: value.trim() });
  }
  const specific = groups.filter(({ agents }) => agents.includes(agent.toLowerCase()));
  const rules = (specific.length ? specific : groups.filter(({ agents }) => agents.includes('*'))).flatMap(({ rules }) => rules);
  const matches = rules.filter(({ pattern }) => matchesRobotsRule(path, pattern));
  matches.sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allow) - Number(a.allow));
  return matches[0]?.allow ?? true;
}

async function readPage(url, robots, audit, cache) {
  for (let redirects = 0; url && redirects <= 4; redirects++) {
    try {
      if (robots) {
        if (!robots.has(url.origin)) robots.set(url.origin,{rules:readPage(new URL('/robots.txt', url)),lastStart:Date.now()});
        const origin=robots.get(url.origin);
        const rules = await origin.rules;
        if (!rules || rules.truncated || (rules.status >= 400 && ![404, 410].includes(rules.status)) ||
            !robotsAllows(rules.body, url.pathname + url.search)) {
          if (audit) audit.readFailure = rules?.status===429?'rateLimited':!rules?'unreadable':'robots';
          return null;
        }
        let details;
        try { details=cache?.get(url); } catch { /* Continue with a fresh request. */ }
        if(details) {
          if(audit) audit.reusedPages=(audit.reusedPages || 0)+1;
          return {status:200,url,details};
        }
        const remaining=origin.lastStart+300-Date.now();
        if(remaining>0) await sleep(remaining);
        origin.lastStart=Date.now();
      }
      const response = await requestWebsite(url);
      if(audit && [401,403,429].includes(response?.status)) audit.readFailure=response.status===429?'rateLimited':'access';
      if (response?.status >= 300 && response.status < 400 && response.location) {
        url = websiteUrl(response.location, url);
      } else return response && { ...response, url };
    } catch { return null; }
  }
  return null;
}

const emailPattern = /(?<![a-z\d.!#$%&'*+/=?^_`{|}~-])[a-z\d.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63})*\.[a-z]{2,63}(?![a-z\d-])/gi;
const roleEmail = /^(?:info|kontakt|contact|office|hello|hallo|ahoj|studio|team|recepce|reception|mail|anfrage|enquiry|enquiries|sales|obchod|poptavky)(?:[.\d+_-]|@)/;
const emailServices = /^(?:gmail\.com|seznam\.cz|email\.cz|outlook\.com|gmx\.(?:at|de|ch|net)|web\.de|icloud\.com|centrum\.(?:cz|sk)|post\.cz|azet\.sk|wp\.pl|onet\.pl)$/;
const contactPage = /(?:kontakt|contact|napiste|spojeni|get-in-touch|impressum|imprint|legal-notice|mentions-legales|(?:^|\/)about(?:-us)?(?:\/|$)|o-nas|o_nas|kapcsolat|contatti|over-ons|nous-joindre)/i;
const companyPage = /(?:^|\/)(?:leistungen|services?|sluzby|sluzba|angebot|uber-uns|ueber-uns|unternehmen|profil|about(?:-us)?|agentur|studio)(?:\/|$)/i;
const nonCompanyIdentity = /(?:internationaler|deutscher|europaischer) verband der|(?:international|european|german) (?:federation|association) of|\bbranchen(?:buch|verzeichnis)\b|\b(?:directory|Verzeichnis) (?:of|fur|der)\b/i;
const phoneLabel = /(?:telefon|phone|téléphone|tel(?:\.|\s*:)|mobil(?:e|ní)?)[\s:]*((?:\+|00)?\d[\d().\-\s]{6,24}\d)/giu;
const folded = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function cleanPhone(raw) {
  const candidate = raw.trim().replace(/^00/, '+').replace(/^(\+\d{1,3}[ .-]*)\(0\)/, '$1');
  if (!/^\+?[\d().\s-]+$/.test(candidate)) return '';
  const digits = candidate.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15 || /^(\d)\1+$/.test(digits)) return '';
  return candidate.startsWith('+') ? `+${digits}` : candidate.replace(/\s+/g, ' ');
}

export function readContact(html, url) {
  const meta = [...html.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => attrs(tag));
  const name = meta.find((entry) => entry.property === 'og:site_name')?.content?.trim() || '';
  const textHtml = html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|noscript)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, ' ');
  const links = [...textHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
    .map(([, attributes, label]) => ({ href: attrs(attributes).href ?? '', label: plain(label) }));
  const emails = new Map();
  const site = hostKey(url);
  function collectEmails(value, explicit, organisation = false, markup = false) {
    const normalized = markup ? value : value.replace(/[\u200b\u200c\u200d\u00ad]/g,'').replace(/\s*[[({]\s*(?:at|ät|zavináč)\s*[\])}]\s*/gi,'@')
      .replace(/\s*[[({]\s*(?:dot|punkt|tečka|bod)\s*[\])}]\s*/gi,'.')
      .replace(/(@[a-z0-9-]+)\s+\.\s*([a-z]{2,})\b/gi,'$1.$2');
    for (const match of normalized.matchAll(emailPattern)) {
      const email = match[0].toLowerCase();
      const domain = email.split('@')[1];
      const ownDomain = site === domain || site.endsWith(`.${domain}`) || domain.endsWith(`.${site}`);
      if (markup && !(ownDomain && roleEmail.test(email))) continue;
      if (/\.(?:png|jpe?g|gif|css|js|svg|webp|bmp|woff2?)$/.test(email) ||
          /^(?:example|sample|jmeno|vzor|ukazka|yourname)@/.test(email)) continue;
      // An operator sometimes uses a second domain for mail. Require a
      // related brand, a mailbox for business enquiries and an explicit link
      // on its contact/legal page, or its own structured organisation record.
      const stem = host => host.split('.').slice(0,-1).join('').replace(/[^a-z0-9]/g,'');
      const brand = stem(site), mailBrand = stem(domain);
      const exactBrand = brand === mailBrand || site.replace(/[.-]/g,'') === mailBrand;
      const related = Math.min(brand.length,mailBrand.length)>=4 && (brand.startsWith(mailBrand) || mailBrand.startsWith(brand));
      const brandToken = mailBrand.length>=3 && site.split(/[.-]/).slice(0,-1).includes(mailBrand);
      const distinctiveBrand = site.split(/[.-]/).slice(0,-1).some(token=>token.length>=5 &&
        !/^(?:agency|agentur|werbeagentur|design|werbung|marketing|studio|media|service)$/.test(token) &&
        (mailBrand===token || mailBrand==='agentur'+token));
      const before=normalized.slice(Math.max(0,match.index-180),match.index);
      const labelled=!markup && /(?:e[ -]?mail(?:-adresse)?|mail)\s*:\s*$/i.test(before);
      const hasOperatorPhone=/(?:telefon|tel\.?|mobil)\s*:?\s*\+?\d[\d\s/.()–-]{6,}/i.test(before);
      const followedByRegistration=/^\s*(?:ust[.-]?id|umsatzsteuer|steuer[ -]?(?:nr|id)|register(?:gericht|nummer)|handelsregister)/i.test(normalized.slice(match.index+email.length,match.index+email.length+42));
      const operatorContact=labelled && hasOperatorPhone && followedByRegistration &&
        /impressum|imprint|legal-notice/i.test(url.pathname) && !/datenschutzbeauftrag|webmaster|umsetzung|technischer kontakt/i.test(before);
      const businessMailbox = (explicit || labelled) && (exactBrand || distinctiveBrand || (roleEmail.test(email) && (related || brandToken))) &&
        (organisation || contactPage.test(url.pathname));
      if ((!ownDomain && !organisation && !(explicit && emailServices.test(domain)) && !businessMailbox && !operatorContact) ||
          /^(?:noreply|no-reply|test|example|privacy|datenschutz|dpo|gdpr|abuse|webmaster)(?:[+._-]|@)/.test(email)) continue;
      const score = (ownDomain ? 12 : 0) + (roleEmail.test(email) ? 8 : 0) + (explicit ? 2 : 0) - (markup ? 4 : 0);
      emails.set(email, Math.max(score, emails.get(email) ?? 0));
    }
  }
  const text = plain(textHtml);
  for (const entry of meta) {
    if ((entry.itemprop || entry.property || '').toLowerCase().split(/\s+/).some(key=>['email','og:email','business:contact_data:email'].includes(key)))
      collectEmails(entry.content || '',true);
  }
  for (const [tag] of textHtml.matchAll(/<[^<>]+\bdata-(?:user|domain)\s*=[^<>]*>/gi)) {
    const data = attrs(tag);
    if (data['data-user'] && data['data-domain']) collectEmails(data['data-user']+'@'+data['data-domain'],true);
  }
  const headings = [...textHtml.matchAll(/<(title|h1|h2)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(([, , heading]) => plain(heading));
  const descriptions = meta.filter((entry) => ['description', 'og:description', 'og:title', 'og:site_name'].includes(entry.name || entry.property))
    .map((entry) => entry.content);
  collectEmails(text, false);
  // Some sites render a public mailbox from attributes or inline UI data.
  // Keep third-party structured records and examples out of this fallback.
  if (!emails.size) {
    const markup = textHtml + '\n' + [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
      .filter(([, tag])=>attrs(tag).type?.toLowerCase() === 'application/json').map(([, , json])=>json).join('\n');
    if (markup.includes('@') || markup.includes('&#')) collectEmails(decode(markup),false,false,true);
  }
  const phones = [];
  const structured = [];
  const structuredOffices=[];
  for (const [,tag,json] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (attrs(tag).type?.toLowerCase() !== 'application/ld+json') continue;
    try {
      const data = JSON.parse(json);
      for (const group of [data].flat()) for (const org of [group,...(Array.isArray(group?.['@graph']) ? group['@graph'] : [])]) {
        if (!org || ![org['@type']].flat().some(t => /^(Organization|LocalBusiness|ProfessionalService|Corporation|AdvertisingAgency)$/i.test(t))) continue;
        if(typeof (org.url || org['@id'])!=='string') continue;
        const owner = websiteUrl(org.url || org['@id'],url);
        if (!owner || hostKey(owner)!==site) continue;
        for(const address of [org.address || []].flat()){
          if(/^\d{5}$/.test(address?.postalCode) && typeof address.addressLocality==='string')
            structuredOffices.push(folded(address.postalCode+' '+address.addressLocality));
        }
        for (const item of [org,...[org.contactPoint || []].flat()]) {
          if (typeof item?.email === 'string') collectEmails(item.email.replace(/^mailto:/i,''),true,true);
          if (typeof item?.telephone === 'string') phones.push(item.telephone);
        }
        for (const v of [org.name,org.description,org.address?.addressLocality]) if (typeof v==='string') structured.push(v);
      }
    } catch { /* Other JSON-LD blocks can still be used. */ }
  }
  for (const { href } of links) {
    if (/^mailto:/i.test(href)) {
      const value = href.slice(7).split('?')[0];
      try { collectEmails(decodeURIComponent(value), true); } catch { /* Invalid percent encoding. */ }
    }
    if (/^tel:/i.test(href)) phones.push(href.slice(4).split(/[;?]/)[0]);
  }
  for (const [, raw] of html.matchAll(/"telephone"\s*:\s*"([^"\\]+)"/gi)) phones.push(raw);
  for (const [, raw] of text.matchAll(phoneLabel)) phones.push(raw);
  const baseTag=textHtml.match(/<base\b[^>]*>/i)?.[0];
  const base=baseTag && websiteUrl(attrs(baseTag).href || '',url);
  const linkBase=base && hostKey(base)===site ? base : url;
  const contactLinks = links.filter(({ href, label }) => contactPage.test(href) || companyPage.test(folded(href)) || /^(?:kontakt(?:y|ujte nas)?|napiste(?: nam)?|spojeni|get in touch|contact(?: us)?|impressum|kapcsolat|contatti)$/i.test(folded(label)))
    .map(({ href }) => websiteUrl(href, linkBase)).filter((link) => link && hostKey(link) === site && link.href !== url.href);
  const emailOptions=[...emails].sort((a,b)=>b[1]-a[1]);
  // Address excerpts distinguish an office from a client city or register court.
  const offices=[...text.matchAll(/(?:(?<![\p{L}.-])[\p{L}.-]{1,64}(?:straße|strasse|str\.|platz|weg|gasse|allee|ring)|\b(?:am|zum|auf der)\s+[\p{L}-]+)\s+\d+[a-z]?(?:\s*[-/]\s*\d+[a-z]?)?\s*[,·|–-]?\s*(?:\d{1,2}\.\s*(?:stock|og|etage)\s+)?(?:D-)?(\d{5}\s+[\p{L}][^|,;<]{0,48})/giu)]
    .filter(m=>!/(?:versicher(?:er|ung)\w*|aufsichtsbehörde|registergericht|schlichtungsstelle|webseite erstellt von|datenschutzbeauftragt\w*)\b/i.test(text.slice(Math.max(0,m.index-135),m.index)))
    .map(m=>folded(m[1]));
  return {
    name: plain(name).slice(0, 160),
    evidence: [url.hostname,...structured,text.slice(0,45_000),text.slice(-4000)].join(' '),
    identity: [name, ...descriptions, ...headings.slice(0, 3)].filter(Boolean).join('\n'),
    services: [...structured,...descriptions, ...headings, ...text.matchAll(/\b(?:wir sind|wir bieten|unsere agentur|als (?:[\wäöüß-]+\s+){0,2}[\wäöüß-]*agentur|wir entwickeln|we are|we develop|we offer|we provide|nabízíme|nabízím|nabízime|ponúkame|provádíme|poskytujeme|zajišťujeme|specializujeme se|jsme|entwickeln wir)\b[^.!?]{0,180}/giu)].map(String).join('\n'),
    email: emailOptions[0] ?? ['', 0], emailOptions, offices:offices.concat(structuredOffices),
    phone: phones.map(cleanPhone).find(Boolean) ?? '',
    contactLinks,
  };
}

export function siteLocality(candidate) {
  const names = cityAliasesByCountry[candidate.country] ?? {};
  const aliases = [candidate.targetCity, ...(Object.hasOwn(names, candidate.targetCity) ? names[candidate.targetCity] : [])];
  const pattern = values => values.filter(Boolean).map(value => folded(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const locality = pattern(aliases);
  const cityMatch = new RegExp('\\b(?:'+locality+')(?![a-z])');
  const address = candidate.catalogAddress;
  const addressNames = pattern([...aliases,address?.locality]);
  const postal = /^\d{5}$/.test(address?.postcode) ? new RegExp('\\b'+address.postcode+'[\\s,–-]+(?:'+addressNames+')(?![a-z])') : null;
  const postalMatches = text => Boolean(postal?.test(text));
  return { locality, postalMatches, matches: text => (!address?.ambiguous && cityMatch.test(text)) || postalMatches(text) };
}

export async function findSiteContact(candidate, { read = readPage, classify = classifyLeadTerm, parse = parseContactPage, cache } = {}) {
  const {locality,matches,postalMatches} = siteLocality(candidate);
  const robots = new Map();
  const reject = reason => { candidate.webOutcome = reason; return null; };
  const load=url=>read(url,robots,candidate,cache);
  const start = await load(candidate.url);
  const home = new URL('/', start?.url ?? candidate.url);
  const homepage = (start?.url ?? candidate.url).href === home.href ? start : await load(home);
  const pages = new Map();
  if (homepage?.body || homepage?.details) pages.set(homepage.url.href, homepage);
  if (start?.body || start?.details) pages.set(start.url.href, start);
  const targets = new Map();
  let name = '';
  let email, phone;
  let evidence = '';
  let services = '';
  let identity = '';
  let parseFailed = false;
  const offices=[];
  const aliases=[candidate.targetCity,...(cityAliasesByCountry[candidate.country]?.[candidate.targetCity] || [])];
  const branchNames=aliases.map(city=>folded(city).replace(/[^a-z0-9]/g,''));
  let branchMailbox=false;
  const officeCity=new RegExp('^\\d{5}\\s+(?:'+locality+')(?![a-z])');
  const localOffice=()=>offices.some(address=>officeCity.test(address));
  const germanAgency = candidate.country === 'DE' && candidate.type === 'marketing';
  const postalCity=new RegExp('\\b\\d{5}\\s+(?:'+locality+')(?![a-z])');
  let postalOnContactPage=false;
  const confirmedLocality=()=>localOffice() || branchMailbox || (!offices.length && postalOnContactPage);
  async function inspect(page) {
    const details = page.details || await parse(page.body, page.url);
    if (!details) {
      parseFailed = true;
      return [];
    }
    if(!page.details && page.cacheTtl) {
      try { cache?.put(page.url,details,page.cacheTtl); } catch { /* The live result remains usable. */ }
    }
    evidence += ` ${folded(details.evidence)}`;
    if (page.url.href === homepage?.url.href || page.url.pathname === '/') identity = details.identity;
    const path=folded(page.url.pathname);
    const offerPage=page.url.href===start?.url.href && /\/(?:sluzby|sluzba|services?|leistungen|angebot)(?:\/|-|$)/.test(path);
    if (page.url.href === homepage?.url.href || page.url.pathname === '/' || offerPage ||
        contactPage.test(page.url.pathname) || companyPage.test(path)) services += `\n${details.services}`;
    name ||= details.name;
    if(page.url.pathname==='/' || contactPage.test(path)){
      offices.push(...(details.offices || []));
      const pageEvidence=folded(details.evidence);
      postalOnContactPage ||= candidate.catalogAddress?.ambiguous ? postalMatches(pageEvidence) : postalCity.test(pageEvidence);
    }
    for(const [value,base] of details.emailOptions || [details.email]) {
      if(!value) continue;
      const branch=branchNames.includes(value.split('@')[0]) && matches(folded(details.evidence));
      const score=base+(branch?32:0);
      if(!email || score>email.score) {
        email={value,score,source:page.url.href};
        branchMailbox=branch;
      }
    }
    if (details.phone && (!phone || contactPage.test(page.url.pathname))) {
      phone = { value: details.phone, source: page.url.href };
    }
    return details.contactLinks;
  }
  for (const page of pages.values()) for (const link of await inspect(page)) targets.set(link.href, link);
  function priority(link) {
    if (/impressum|imprint|legal-notice|mentions-legales/i.test(link.pathname)) return 0;
    return /kontakt|contact|kapcsolat|napiste|spojeni|get-in-touch/i.test(link.pathname) ? 1 : 2;
  }
  const pageKey=url=>hostKey(url)+url.pathname.replace(/\/$/,'')+url.search;
  const checkedPaths = new Set([...pages.values()].map(p => pageKey(p.url)));
  const fallbackPaths = candidate.contactPaths.map(path=>new URL(path,home));
  const unchecked = link => !checkedPaths.has(pageKey(link));
  let readable = pages.size;
  for (let i=0; i<6; i++) {
    if (email?.score >= 12 && phone && (!candidate.job || matches(evidence)) &&
        (!germanAgency || confirmedLocality()) &&
        classify(candidate.type, candidate.searchTerm, services)) break;
    const discovered = [...targets.values()].filter(unchecked).sort((a,b)=>priority(a)-priority(b));
    const fallback = fallbackPaths.find(unchecked);
    const needsServiceEvidence = email && !classify(candidate.type, candidate.searchTerm, services);
    const serviceLink = needsServiceEvidence && discovered.find(link => companyPage.test(folded(link.pathname)));
    const url = serviceLink || discovered.find(link=>priority(link)<2) || (!email && fallback) || discovered[0] || fallback;
    if (!url) break;
    checkedPaths.add(pageKey(url));
    const page = await load(url);
    if (page?.body || page?.details) {
      readable++;
      checkedPaths.add(pageKey(page.url));
      for (const link of await inspect(page)) targets.set(link.href,link);
    }
  }
  candidate.webEmailFound = Boolean(email);
  if (!email && !phone) return reject(parseFailed ? 'parseError' : readable ? 'noContact' : candidate.readFailure || 'unreadable');
  if (nonCompanyIdentity.test(folded(identity))) return reject('identity');
  const official = [...pages.values()][0]?.url ?? home;
  const category = classify(candidate.type, candidate.searchTerm, services);
  if (!category) return reject('category');
  const city = matches(evidence) ? candidate.targetCity : '';
  if (germanAgency && candidate.job && !confirmedLocality()) return reject('city');
  if (germanAgency && offices.length && !confirmedLocality()) return reject('city');
  const localDomain = hostKey(official).endsWith(`.${candidate.country.toLowerCase()}`);
  if (!city && (candidate.job || !localDomain)) return reject('city');
  if (germanAgency && !localDomain && !phone?.value.startsWith('+49') && !postalMatches(evidence) &&
      !new RegExp(`\\b\\d{5}\\s+(?:${locality})(?![a-z])`).test(evidence)) return reject('country');
  candidate.webOutcome = email ? 'email' : 'phoneOnly';
  if (germanAgency && phone?.value.startsWith('0')) phone.value = `+49${phone.value.replace(/\D/g, '').slice(1)}`;
  return { ...candidate, city, category, website: official.origin, company: name || candidate.title.slice(0, 160) || hostKey(official), email, phone };
}
