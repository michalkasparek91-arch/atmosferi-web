import {directoryHost} from './lead-quality.mjs';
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
  'booking.com', 'readytotrip.com', 'a-hotel.com', 'postleitzahl.net', 'presseportal.de',
  'wikimedia.org', 'wikivoyage.org', 'geocaching.com', 'kleinanzeigen.de', 'ohne-makler.net',
]);

export function websiteUrl(value, base) {
  try {
    const url = new URL(value, base);
    const hostname = url.hostname.replace(/\.$/, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port ||
        !hostname.includes('.') || isIP(hostname) || /(?:^|\.)(?:google|sortlist|yelp)\.[a-z.]+$/.test(hostname)) return null;
    const labels = hostname.split('.');
    if (directoryHost(hostname) || labels.some((_, index) => ignoredDomains.has(labels.slice(index).join('.')))) return null;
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
  // Small business sites are often slow; 12 s matches what the Sheets workflow allowed.
  const signal = AbortSignal.timeout(12000);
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

export async function readPage(url, robots, audit, cache) {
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
const roleEmail = /^(?:info|kontakt|contact|office|hello|hallo|ahoj|studio|team|recepce|reception|mail|anfrage|enquiry|enquiries|sales|obchod|poptavky|post|postmottak|firmapost|epost|kontor|salg|salj|bestilling|booking|bokning|kundeservice|kundservice|order|prodaja|kancelarija|ured|ufficio|oficina|contacto|contatti|biuro|iroda|toimisto|asiakaspalvelu)(?:[.\d+_-]|@)/;
// Free mailbox providers small businesses use as their only address, across the supported markets.
const emailServices = /^(?:g(?:oogle)?mail\.com|seznam\.cz|email\.cz|(?:outlook|hotmail|live|msn|windowslive)\.[a-z.]{2,6}|yahoo\.[a-z.]{2,6}|ymail\.com|gmx\.[a-z]{2,4}|web\.de|t-online\.de|freenet\.de|icloud\.com|me\.com|mac\.com|aol\.[a-z.]{2,6}|proton(?:mail)?\.(?:me|com|ch)|pm\.me|centrum\.(?:cz|sk)|post\.cz|azet\.sk|wp\.pl|onet\.pl|o2\.pl|interia\.pl|freemail\.hu|citromail\.hu|mail\.ru|yandex\.[a-z]{2,4}|telia\.com|online\.no|broadpark\.no|bluezone\.no|c2i\.net|bredband\.net|comhem\.se|spray\.se|glocalnet\.net|tele2\.se|jubii\.dk|mail\.dk|youmail\.dk|suomi24\.fi|luukku\.com|eunet\.rs|open\.telekom\.rs|mts\.rs|sbb\.rs|ptt\.rs|orion\.rs|neobee\.net|t-com\.me|t-home\.mk|net\.hr|inet\.hr|siol\.net|abv\.bg|dir\.bg|otenet\.gr|libero\.it|virgilio\.it|tiscali\.it|alice\.it|tin\.it|orange\.fr|free\.fr|wanadoo\.fr|laposte\.net|sfr\.fr|telenet\.be|skynet\.be|ziggo\.nl|kpnmail\.nl|home\.nl|planet\.nl|sapo\.pt|terra\.es|telefonica\.net|eircom\.net|inbox\.(?:lv|lt)|mail\.ee|hot\.ee|bluewin\.ch|a1\.net|aon\.at|chello\.at)$/;
// Hosting and site-builder support addresses shown on parked or default pages.
const hostingProvider = /(?:^|\.)(?:loopia|one|wix|wixsite|squarespace|godaddy|secureserver|hostinger|websupport|wedos|active24|forpsi|binero|domeneshop|webhuset|simply|ionos|strato|ovh|hetzner|cloudflare|wordpress|jimdo|webnode|weebly|zoner|gigaserver|hostgator|bluehost|namecheap|one-com|uniweb|beebyte|crystone|nordicway|hosting|webhosting)\.[a-z.]{2,6}$/;
// Sample addresses in forms and templates.
const placeholderEmail = /^(?:user|name|navn|namn|ime|nimi|email|epost|your|din|ditt|deine?|ihre?|vas|vase|tvoj|max\.mustermann|john\.doe|jan\.novak)@(?:domain|domene|doman|domen|example|beispiel|eksempel|firma|company|yourdomain|dittdomene|email|mail)\./;
const contactWords = /(?:kontakt|contact|napiste|spojeni|get-in-touch|impressum|imprint|legal-notice|mentions-legales|(?:^|\/)about(?:-us)?(?:\/|$)|o-nas|o_nas|kapcsolat|contatt|over-ons|nous-joindre|om-oss|om_oss|om-os|o-nama|o_nama|yhteystied|ota-yhteytta|yhteys|epikoinon|despre-noi|chi-siamo|quienes-somos|sobre-nos|a-propos|контакт|о-нама|о-нас|επικοινων)/i;
const contactPage = { test: path => { if (contactWords.test(path)) return true; try { return contactWords.test(decodeURIComponent(path)); } catch { return false; } } };
const companyPage = /(?:^|\/)(?:leistungen|services?|sluzby|sluzba|angebot|uber-uns|ueber-uns|unternehmen|profil|about(?:-us)?|agentur|studio)(?:\/|$)/i;
const nonCompanyIdentity = /(?:internationaler|deutscher|europaischer) verband der|(?:international|european|german) (?:federation|association) of|\bbranchen(?:buch|verzeichnis)\b|\b(?:directory|Verzeichnis) (?:of|fur|der)\b/i;
const phoneLabel = /(?:telefon(?:nummer)?|phone|téléphone|teléfono|telefono|puhelin|tlf\.?|тел(?:ефон)?\.?|τηλ\.?|tel\b\.?|\bfon\b|rufnummer|festnetz|zentrale|handy|mob(?:il(?:e|ní|funk|tel)?)?\b\.?)[\s:.]*((?:\+|00)?\d[\d().\-\s/]{6,24}\d)/giu;
// Imprints often use a bare "T" before an international number ("T +49 (0) 2204 96 39 10").
const shortPhoneLabel = /(?<![\p{L}\d])T[\s.:]+((?:\+|00)\d[\d().\-\s/]{6,24}\d)/gu;
const folded = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function cleanPhone(raw) {
  const candidate = raw.trim().replace(/^00/, '+').replace(/^(\+\d{1,3}[ .-]*)\(0\)\s*/, '$1').replace(/\s*\/\s*/g, ' ');
  if (!/^\+?[\d().\s-]+$/.test(candidate)) return '';
  const digits = candidate.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15 || /^(\d)\1+$/.test(digits)) return '';
  return candidate.startsWith('+') ? `+${digits}` : candidate.replace(/\s+/g, ' ');
}

const looksLikeEmail = value => /^[a-z\d.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63})*\.[a-z]{2,63}$/i.test(value);
const mailAnchor = value => {
  const email = decode(String(value)).replace(/^mailto:/i,'').trim();
  return looksLikeEmail(email) ? ` <a href="mailto:${email}">${email}</a> ` : '';
};
function cloudflareEmail(hex) {
  if (!/^(?:[\da-f]{2}){3,}$/i.test(hex)) return '';
  const key = Number.parseInt(hex.slice(0, 2), 16);
  const bytes = [];
  for (let i = 2; i < hex.length; i += 2) bytes.push(Number.parseInt(hex.slice(i, i + 2), 16) ^ key);
  return Buffer.from(bytes).toString('utf8');
}
const base64Text = value => { try { return Buffer.from(value, 'base64').toString('utf8'); } catch { return ''; } };

// Split a JavaScript expression on top-level "+" while respecting string literals.
function plusParts(expression) {
  const parts = [];
  let start = 0, quote = null, depth = 0;
  for (let i = 0; i < expression.length; i++) {
    const ch = expression[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === '+' && !depth) { parts.push(expression.slice(start, i)); start = i + 1; }
  }
  if (quote || depth) return null;
  parts.push(expression.slice(start));
  return parts;
}
const jsLiteral = /^(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1$/;
const unescapeJs = value => value.replace(/\\(?:x([\da-f]{2})|u([\da-f]{4})|([\s\S]))/gi,
  (_, hex, unicode, char) => hex ? String.fromCharCode(Number.parseInt(hex, 16)) : unicode ? String.fromCharCode(Number.parseInt(unicode, 16)) : char);
// Evaluate only string concatenation (no code execution): enough for mail cloakers such as
// Joomla's "var addy = 'inf' + '&#64;' + ...; addy = addy + 'domain' + '&#46;' + 'de';".
export function scriptStrings(js) {
  const env = new Map(), out = [];
  const evaluate = expression => {
    const parts = plusParts(expression.trim());
    if (!parts) return null;
    let text = '';
    for (const raw of parts) {
      const part = raw.trim();
      const literal = part.match(jsLiteral);
      if (literal) { if (literal[1] === '`' && literal[2].includes('${')) return null; text += unescapeJs(literal[2]); }
      else if (/^[A-Za-z_$][\w$]*$/.test(part) && env.has(part)) text += env.get(part);
      else return null;
    }
    return text;
  };
  const statements = [];
  let start = 0, quote = null;
  for (let i = 0; i < js.length; i++) {
    const ch = js[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === ';' || ch === '\n') { statements.push(js.slice(start, i)); start = i + 1; }
  }
  statements.push(js.slice(start));
  for (const statement of statements) {
    const assignment = statement.match(/^\s*(?:(?:var|let|const)\s+)?([A-Za-z_$][\w$]*)\s*(\+?=)(?!=)\s*([\s\S]+)$/);
    if (assignment) {
      const value = evaluate(assignment[3]);
      if (value != null) { env.set(assignment[1], (assignment[2] === '+=' ? env.get(assignment[1]) ?? '' : '') + value); continue; }
    }
    const sink = statement.match(/(?:\.(?:innerHTML|textContent|href)\s*\+?=|document\.write(?:ln)?\s*\(|\.setAttribute\s*\(\s*['"]href['"]\s*,)\s*([\s\S]+?)\)?\s*$/);
    if (sink) { const value = evaluate(sink[1]); if (value != null) out.push(value); }
  }
  return [...env.values(), ...out];
}

// Turn common anti-spam encodings back into plain mailto links before parsing.
export function revealEmails(html) {
  if (!/data-cfemail|email-protection|joomla-hidden-mail|<script|direction\s*:\s*rtl/i.test(html)) return html;
  let page = html
    .replace(/<([a-z][\w-]*)\b[^>]*\bdata-cfemail\s*=\s*["']([\da-f]+)["'][^>]*>[\s\S]*?<\/\1>/gi, (_, _tag, hex) => mailAnchor(cloudflareEmail(hex)))
    .replace(/href\s*=\s*["'][^"']*\/cdn-cgi\/l\/email-protection#([\da-f]+)["']/gi, (_, hex) => {
      const email = cloudflareEmail(hex);
      return looksLikeEmail(email) ? `href="mailto:${email}"` : 'href="#"';
    })
    .replace(/<joomla-hidden-mail\b([^>]*)>[\s\S]*?<\/joomla-hidden-mail>/gi, (_, attributes) => {
      const data = attrs(attributes);
      const email = data.first && data.last ? base64Text(data.first) + '@' + base64Text(data.last) : '';
      return mailAnchor(email) || mailAnchor(base64Text(data.text || ''));
    })
    .replace(/<([a-z][\w-]*)\b[^>]*style\s*=\s*["'][^"']*direction\s*:\s*rtl[^"']*["'][^>]*>([^<]{6,120})<\/\1>/gi, (match, _tag, text) => {
      const reversed = [...decode(text).trim()].reverse().join('');
      return looksLikeEmail(reversed) ? mailAnchor(reversed) : match;
    });
  page = page.replace(/(<script\b([^>]*)>)([\s\S]*?)(<\/script>)/gi, (match, open, tag, body, close) => {
    const type = attrs(tag).type?.toLowerCase();
    if ((type && !/javascript|module/.test(type)) || body.length > 30000 || !body.includes('+') ||
        !/@|&#0*64;|&#x0*40;|\\x40|\\u0040|mailto|addy|cloak/i.test(body)) return match;
    const found = new Set();
    for (const value of scriptStrings(body)) {
      for (const [email] of decode(value).replace(/<[^>]*>/g, ' ').matchAll(emailPattern)) found.add(email.toLowerCase());
    }
    return match + [...found].map(mailAnchor).join('');
  });
  return page;
}

export function readContact(html, url) {
  html = revealEmails(html);
  const meta = [...html.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => attrs(tag));
  const name = meta.find((entry) => entry.property === 'og:site_name')?.content?.trim() || '';
  const textHtml = html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|noscript)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, ' ');
  const links = [...textHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
    .map(([, attributes, label]) => ({ href: attrs(attributes).href ?? '', label: plain(label) }));
  const emails = new Map(), loose = new Map();
  const site = hostKey(url);
  function collectEmails(value, explicit, organisation = false, markup = false) {
    const rot13 = t => t.replace(/[a-z]/gi, c => String.fromCharCode((c <= 'Z' ? 65 : 97) + (c.toLowerCase().charCodeAt(0) - 97 + 13) % 26));
    // ROT13 mail scripts publish "vasb[at]natzb.fr" for info@angmo.se: decode when the result is this
    // business's domain, a related brand on the same country domain, or a role mailbox.
    if (!markup && !explicit) {
      const decodedMail = [];
      value = value.replace(/\b([a-z0-9._-]{1,64})\s*[[(]\s*at\s*[\])]\s*([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})*\.[a-z]{2,})\b/gi, (all, user, domain) => {
        const decoded = rot13(domain).toLowerCase(), mailbox = rot13(user).toLowerCase();
        const brand = site.split('.').slice(0, -1).join(''), mailBrand = decoded.split('.').slice(0, -1).join('');
        const sameTld = decoded.split('.').at(-1) === site.split('.').at(-1);
        const related = Math.min(brand.length, mailBrand.length) >= 4 && (brand.startsWith(mailBrand) || mailBrand.startsWith(brand));
        if (decoded === site || site.endsWith('.' + decoded) || decoded.endsWith('.' + site) || (sameTld && (related || roleEmail.test(mailbox + '@')))) {
          decodedMail.push(mailbox + '@' + decoded); return ' ';
        }
        return all;
      });
      if (decodedMail.length) collectEmails(decodedMail.join(' '), true, organisation);
    }
    const normalized = markup ? value : value.replace(/[\u200b\u200c\u200d\u00ad]/g,'').replace(/\s*[[({]\s*(?:at|ät|zavináč)\s*[\])}]\s*/gi,'@')
      .replace(/\s*[[({]\s*(?:dot|punkt|tečka|bod)\s*[\])}]\s*/gi,'.')
      .replace(/(@[a-z0-9-]+)\s+\.\s*([a-z]{2,})\b/gi,'$1.$2')
      .replace(/([a-z0-9._%+-])\s+@\s+([a-z0-9-])/gi,'$1@$2')
      .replace(/\b([a-z0-9._%+-]{2,64})\s+(?:at|ät)\s+([a-z0-9-]{2,63}(?:\s+(?:dot|punkt)\s+[a-z0-9-]{2,63})+)\b/gi,
        (_,user,domain)=>user+'@'+domain.replace(/\s+(?:dot|punkt)\s+/gi,'.'));
    for (const match of normalized.matchAll(emailPattern)) {
      // "<span>MEJL</span><strong>name@x.se</strong>" reads as "MEJLname@x.se": drop the glued label.
      const glued = /^(?:MEJL|MAIL|E-?MAIL|E-?POST|EPOST|KONTAKT|ADRESA|ADRESSE)(?=[a-z0-9])/.exec(match[0]);
      if (glued) match[0] = match[0].slice(glued[0].length);
      const email = match[0].toLowerCase().replace(/^([^@]*?)[._-]?(?:kein-?spam|no-?spam|anti-?spam|removethis|remove-this)[._-]?([^@]*@)/, (all, before, after) => before + after.replace(/^[._-]/, '') || all);
      if (email.startsWith('@')) continue;
      const domain = email.split('@')[1];
      const ownDomain = site === domain || site.endsWith(`.${domain}`) || domain.endsWith(`.${site}`);
      if (markup && !(ownDomain && roleEmail.test(email))) continue;
      if (/\.(?:png|jpe?g|gif|css|js|svg|webp|bmp|woff2?)$/.test(email) ||
          /^(?:example|sample|jmeno|vzor|ukazka|yourname)@/.test(email) || placeholderEmail.test(email)) continue;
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
      const labelled=!markup && /(?:e[ -]?mail(?:-adresse|-adresa|-osoite)?|mail|e-?post(?:adress)?|e-?pošta|e-?posta|sähköposti|correo(?: electrónico)?|posta elettronica|е-?пошта|имејл|e-?mejl|email)\s*:\s*$/i.test(before);
      const hasOperatorPhone=/(?:telefon|tel\.?|\bfon|mobil)\s*:?\s*\+?\d[\d\s/.()–-]{6,}/i.test(before);
      const followedByRegistration=/^\s*(?:ust[.-]?id|umsatzsteuer|steuer[ -]?(?:nr|id)|register(?:gericht|nummer)|handelsregister)/i.test(normalized.slice(match.index+email.length,match.index+email.length+42));
      const contactBlock=labelled && hasOperatorPhone && /\b\d{5}\s+\p{L}/u.test(before) &&
        /kontakt|contact/i.test(url.pathname) && roleEmail.test(email) && !hostingProvider.test(domain);
      const operatorContact=labelled && hasOperatorPhone &&
        ((followedByRegistration && /impressum|imprint|legal-notice/i.test(url.pathname)) || contactBlock) &&
        !/datenschutz|webmaster|umsetzung|technischer kontakt|powered by|erstellt von|pressekontakt|lieferant/i.test(before);
      const businessMailbox = (explicit || labelled) && (exactBrand || distinctiveBrand || (roleEmail.test(email) && (related || brandToken))) &&
        (organisation || contactPage.test(url.pathname));
      const blocked = /^(?:noreply|no-reply|test|example|privacy|datenschutz|dpo|gdpr|abuse|webmaster)(?:[+._-]|@)/.test(email);
      if ((!ownDomain && !organisation && !(explicit && emailServices.test(domain)) && !businessMailbox && !operatorContact) || blocked) {
        // A catalogue business (already identified) may use another domain or a free mailbox: remember
        // addresses it publishes as its own (a mailto link or "E-mail:"), but not a web agency's credit line.
        const credit = /(?:webdesign|web design|design(?:ed)? by|made by|developed by|powered by|utvecklad av|levert av|laget av|izrada(?: sajta| web)?|izradio|realizacija|webbyrå|webbureau|tvorba webu|vytvořil|erstellt von|umsetzung)/i
          .test(normalized.slice(Math.max(0, match.index - 120), match.index + email.length + 60));
        if (!blocked && !markup && (explicit || labelled || emailServices.test(domain)) && !credit && !hostingProvider.test(domain)) loose.set(email, Math.max((roleEmail.test(email) ? 4 : 0) + (contactPage.test(url.pathname) ? 2 : 0), loose.get(email) ?? 0));
        continue;
      }
      const score = (ownDomain ? 12 : 0) + (roleEmail.test(email) ? 8 : 0) + (explicit ? 2 : 0) - (markup ? 4 : 0);
      emails.set(email, Math.max(score, emails.get(email) ?? 0));
    }
  }
  const text = plain(textHtml);
  for (const entry of meta) {
    if ((entry.itemprop || entry.property || '').toLowerCase().split(/\s+/).some(key=>['email','og:email','business:contact_data:email'].includes(key)))
      collectEmails(entry.content || '',true);
  }
  // Email Encoder Bundle (WordPress): data-enc-email="vasb[at]natzb.fr" is ROT13 of info@angmo.se.
  for (const [, encoded] of html.matchAll(/\bdata-enc-email\s*=\s*["']([^"']{3,200})["']/gi)) {
    const rot = t => t.replace(/[a-z]/gi, c => String.fromCharCode((c <= 'Z' ? 65 : 97) + (c.toLowerCase().charCodeAt(0) - 97 + 13) % 26));
    const plainMail = encoded.split(/\s*\[at\]\s*|@/i).map(rot).join('@');
    collectEmails(plainMail, true);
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
            structuredOffices.push(address.postalCode+' '+address.addressLocality);
        }
        for (const item of [org,...[org.contactPoint || []].flat()]) {
          if (typeof item?.email === 'string') collectEmails(item.email.replace(/^mailto:/i,''),true,true);
          if (typeof item?.telephone === 'string') phones.push(item.telephone);
        }
        if ([org['@type']].flat().some(type => /^AdvertisingAgency$/i.test(type))) structured.push('advertising agency');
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
  for (const [, raw] of text.matchAll(shortPhoneLabel)) phones.push(raw);
  const baseTag=textHtml.match(/<base\b[^>]*>/i)?.[0];
  const base=baseTag && websiteUrl(attrs(baseTag).href || '',url);
  const linkBase=base && hostKey(base)===site ? base : url;
  const contactLinks = links.filter(({ href, label }) => contactPage.test(href) || companyPage.test(folded(href)) || /^(?:kontakt(?:y|ujte nas|a oss| oss| os|i|ai|irajte nas)?|napiste(?: nam)?|spojeni|get in touch|contact(?:o|os| us)?|impressum|kapcsolat|contatti|contattaci|yhteystiedot|ota yhteytta|om oss|o nama|контакт(?:и)?|kontaktirajte nas|επικοινωνια)$/i.test(folded(label)))
    .map(({ href }) => websiteUrl(href, linkBase)).filter((link) => link && hostKey(link) === site && link.href !== url.href);
  const emailOptions=[...emails].sort((a,b)=>b[1]-a[1]);
  // Address excerpts distinguish an office from a client city or register court.
  const offices=[...text.matchAll(/(?:(?<![\p{L}.-])[\p{L}.-]{1,64}(?:straße|strasse|str\.|platz|weg|gasse|allee|ring)|\b(?:am|zum|auf der)\s+[\p{L}-]+)\s+\d+[a-z]?(?:\s*[-/]\s*\d+[a-z]?)?\s*[,·|–-]?\s*(?:\d{1,2}\.\s*(?:stock|og|etage)\s+)?(?:D-)?(\d{5}\s+[\p{L}][^|,;<]{0,48})/giu)]
    .filter(m=>!/(?:versicher(?:er|ung)\w*|aufsichtsbehörde|registergericht|schlichtungsstelle|webseite erstellt von|datenschutzbeauftragt\w*)\b/i.test(text.slice(Math.max(0,m.index-135),m.index)))
    .map(m=>m[1].trim());
  return {
    name: plain(name).slice(0, 160),
    description: plain(meta.find(entry=>entry.name==='description' || entry.property==='og:description')?.content || '').replace(/\s+/g,' ').trim().slice(0,500),
    evidence: [url.hostname,...structured,text.slice(0,45_000),text.slice(-4000)].join(' '),
    identity: [name, ...descriptions, ...headings.slice(0, 3)].filter(Boolean).join('\n'),
    services: [...structured,...descriptions, ...headings, ...text.matchAll(/\b(?:wir sind|wir bieten|unsere agentur|als (?:[\wäöüß-]+\s+){0,2}[\wäöüß-]*agentur|wir entwickeln|we are|we develop|we offer|we provide|nabízíme|nabízím|nabízime|ponúkame|provádíme|poskytujeme|zajišťujeme|specializujeme se|jsme|entwickeln wir)\b[^.!?]{0,180}/giu)].map(String).join('\n'),
    email: emailOptions[0] ?? ['', 0], emailOptions, looseEmails: [...loose].sort((a, b) => b[1] - a[1]), offices:offices.map(folded).concat(structuredOffices.map(folded)),
    officePlaces:offices.concat(structuredOffices),
    phone: phones.map(cleanPhone).find(Boolean) ?? '',
    contactLinks,
  };
}

const cityPrefixes = /^(?:bad|bergisch|sankt|st\.|schwäbisch|neu|alt|groß|gross|klein|hansestadt|lutherstadt|hann\.|markt|stadt|ostseebad|nordseebad|seebad|kurort)$/i;
const cityStop = /^(?:deutschland|germany|telefon\w*|tel\.?|fon|fax|telefax|mobil\w*|kontakt\w*|handelsregister|registergericht|amtsgericht|vertreten|haus|büro|buro|standort|einzugsgebiet|neue|offizielle|auf|dieses|websites?|consumer|erreichbar|e-?mail|mail|web|internet|geschäftsführ\w*|inhaber\w*|ust\.?|steuer\w*|germany|de)$/i;
// "23562 Lübeck Handelsregister: …" → "Lübeck"; "45468 Mülheim an der Ruhr" → "Mülheim an der Ruhr".
export function officeCityName(place) {
  const words = place.replace(/^(?:D-)?\d{5}\s+/, '').split(/\s+/);
  const name = [];
  for (let i = 0; i < words.length && name.length < 5; i++) {
    const word = words[i].replace(/[,;:·|]+$/, '');
    if (!word || cityStop.test(word)) break;
    if (!name.length) { if (!/^\p{Lu}[\p{L}.\-]*$/u.test(word)) break; name.push(word); if (words[i].length !== word.length) break; continue; }
    if (/^\([\p{L}. ]{2,20}\)$/u.test(word)) { name.push(word); break; }
    if (/^(?:an|am|im|in|ob|bei|a\.|i\.|v\.|d\.)$/.test(word) && /^(?:der|dem|den|d\.)?$/.test(words[i + 1] ?? '') === false && /^\p{Lu}/u.test(words[i + 1] ?? '')) { name.push(word, words[++i].replace(/[,;:·|]+$/, '')); continue; }
    if (/^(?:an|ob)$/.test(word) && /^(?:der|dem|den)$/.test(words[i + 1] ?? '') && /^\p{Lu}/u.test(words[i + 2] ?? '')) { name.push(word, words[i + 1], words[i + 2].replace(/[,;:·|]+$/, '')); i += 2; continue; }
    if (name.length === 1 && cityPrefixes.test(name[0]) && /^\p{Lu}[\p{L}\-]*$/u.test(word)) { name.push(word); continue; }
    break;
  }
  const result = name.join(' ').replace(/(\p{L}{3,})\.$/u, '$1');
  return result.length >= 2 && !cityStop.test(result) ? result : '';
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

// Country-code domains that can belong to a business in the target country. Generic
// "vanity" ccTLDs (.io, .co, .tv …) are treated like .com.
const neighbourDomains = { DE:['de','at','ch'], AT:['at','de','ch'], CH:['ch','de','at','li'], CZ:['cz','sk'], SK:['sk','cz'],
  PL:['pl'], HU:['hu'], GB:['uk'], US:['us'], FR:['fr'] };
const genericCcTlds = new Set(['eu','io','co','me','tv','fm','ai','gg','ly','to','cc','ws','la','sh','ac','vc','am','so','is','im','ag','gl','in']);
export function foreignDomain(url, country) {
  const tld = url.hostname.toLowerCase().replace(/\.$/, '').split('.').at(-1);
  const allowed = neighbourDomains[country];
  return Boolean(allowed && tld.length === 2 && !genericCcTlds.has(tld) && !allowed.includes(tld));
}

export async function findSiteContact(candidate, { read = readPage, classify = classifyLeadTerm, parse = parseContactPage, cache } = {}) {
  const reject = reason => { candidate.webOutcome = reason; return null; };
  const excluded = url => !websiteUrl(url.href) || (candidate.type==='marketing' && /(?:^|\.)meetergo\.com$/.test(hostKey(url)));
  if (excluded(candidate.url)) return reject('identity');
  if (foreignDomain(candidate.url, candidate.country)) return reject('country');
  const {locality,matches,postalMatches} = siteLocality(candidate);
  const robots = new Map();
  const load=url=>read(url,robots,candidate,cache);
  const start = await load(candidate.url);
  const home = new URL('/', start?.url ?? candidate.url);
  if (excluded(home)) return reject('identity');
  const homepage = (start?.url ?? candidate.url).href === home.href ? start : await load(home);
  const pages = new Map();
  if (homepage?.body || homepage?.details) pages.set(homepage.url.href, homepage);
  if (start?.body || start?.details) pages.set(start.url.href, start);
  const targets = new Map();
  let name = '';
  let description,descriptionSource;
  let email, phone;
  const card=candidate.mapCard;
  const listed=card?.website && websiteUrl(/^https?:\/\//i.test(card.website)?card.website:'https://'+card.website);
  const matchedCard=listed && pages.size && hostKey(listed)===hostKey(home) && card.id?.startsWith('ypid:');
  const mapSource=matchedCard?'https://www.bing.com/maps?'+new URLSearchParams({ss:'ypid.'+card.id.slice(5),q:card.name+' '+(card.address||'')}):null;
  const looseFound = [];
  let evidence = '';
  let services = '';
  let identity = '';
  let parseFailed = false;
  const offices=[];
  const officePlaces=[];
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
    if (mapSource && page.url.href===homepage?.url.href && details.description) {
      description=details.description;
      descriptionSource=page.url.href;
    }
    if(page.url.pathname==='/' || contactPage.test(path)){
      offices.push(...(details.offices || []));
      if(contactPage.test(path) || page.url.pathname==='/') officePlaces.push(...(details.officePlaces || []));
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
    for (const [value, base] of details.looseEmails || []) looseFound.push({ value, score: base, source: page.url.href, contact: contactPage.test(path) });
    if (details.phone && (!phone || contactPage.test(page.url.pathname))) {
      phone = { value: details.phone, source: page.url.href };
    }
    return details.contactLinks;
  }
  for (const page of pages.values()) for (const link of await inspect(page)) targets.set(link.href, link);
  function priority(link) {
    if (/impressum|imprint|legal-notice|mentions-legales/i.test(link.pathname)) return 0;
    let path = link.pathname; try { path = decodeURIComponent(path); } catch { /* keep encoded */ }
    return /kontakt|contact|kapcsolat|napiste|spojeni|get-in-touch|contatt|yhteystied|ota-yhteytta|epikoinon|контакт|επικοινων/i.test(path) ? 1 : 2;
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
  const websiteCategory=mapSource && classify(candidate.type,candidate.searchTerm,services);
  if (mapSource) {
    const number=typeof card.phone==='string' && cleanPhone(card.phone);
    if (!phone && number) phone={value:number,source:mapSource};
    if (!email && card.email && looksLikeEmail(card.email) &&
        (hostKey(home)===card.email.split('@')[1].toLowerCase() || emailServices.test(card.email.split('@')[1])) &&
        !/^(?:no-?reply|example|sample|test)@/i.test(card.email))
      email={value:card.email.toLowerCase(),source:mapSource};
    if (card.category) services+='\n'+card.category;
    candidate.mapSource=mapSource;
    candidate.description=card.description || description;
    candidate.descriptionSource=card.description?mapSource:descriptionSource;
  }
  // A catalogue business (e.g. Overture Places for Zrobee) is already identified and placed:
  // only its published contact and the text of its own pages are needed.
  if (/\b(?:inzertni (?:server|portal)|katalog (?:firem|nabidek)|branchenverzeichnis)\b/i.test(folded(identity)))return reject('identity');
  if (candidate.trustCatalog) {
    candidate.offerText = services;
    candidate.siteText = services + '\n' + evidence;
    // An address on another domain counts only as a free mailbox, a related name, or from the business's contact page.
    const names = folded(`${candidate.title || ''} ${hostKey(home)}`).split(/[^a-z0-9]+/).filter(t => t.length >= 4);
    const acceptable = l => {
      const domain = l.value.split('@')[1], stem = domain.split('.').slice(0, -1).join('').replace(/[^a-z0-9]/g, '');
      return emailServices.test(domain) || l.contact || names.some(t => stem.includes(t) || (stem.length >= 4 && t.includes(stem)));
    };
    const loose = looseFound.filter(acceptable).sort((a, b) => b.score - a.score)[0];
    if (!email && loose) { email = loose; candidate.webEmailFound = true; candidate.looseEmail = true; }
    if (!email && !phone) return reject(parseFailed ? 'parseError' : readable ? 'noContact' : candidate.readFailure || 'unreadable');
    candidate.webOutcome = email ? 'email' : 'phoneOnly';
    return { ...candidate, company: name || candidate.title, website: ([...pages.values()][0]?.url ?? home).origin, email, phone };
  }
  if (!email && !phone) return reject(parseFailed ? 'parseError' : readable ? 'noContact' : candidate.readFailure || 'unreadable');
  if (nonCompanyIdentity.test(folded(identity))) return reject('identity');
  const official = [...pages.values()][0]?.url ?? home;
  const category = classify(candidate.type, candidate.searchTerm, services);
  if (!category) return reject('category');
  if (mapSource && !websiteCategory) {
    category.needsReview=true;
    candidate.categoryFromMap=true;
  }
  const localDomain = hostKey(official).endsWith(`.${candidate.country.toLowerCase()}`);
  // A German agency whose imprint names another town is still a valid lead: keep it with its
  // own office city instead of discarding it because the search was for a neighbouring town.
  let relocated = '';
  if (germanAgency && !confirmedLocality() && (candidate.job || offices.length)) {
    const germanEvidence = localDomain || /^\+49|^0[1-9]/.test(phone?.value || '') ||
      officePlaces.some(place => /deutschland|germany/i.test(place)) || /\bdeutschland\b/.test(evidence);
    const counts = new Map();
    for (const place of officePlaces) {
      const name = officeCityName(place);
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
    relocated = germanEvidence ? [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || '' : '';
    if (!relocated) return reject('city');
  }
  const city = relocated || (matches(evidence) ? candidate.targetCity : '');
  if (!city && (candidate.job || !localDomain)) return reject('city');
  if (germanAgency && !relocated && !localDomain && !phone?.value.startsWith('+49') && !postalMatches(evidence) &&
      !new RegExp(`\\b\\d{5}\\s+(?:${locality})(?![a-z])`).test(evidence)) return reject('country');
  candidate.webOutcome = email ? 'email' : 'phoneOnly';
  if (germanAgency && phone?.value.startsWith('0')) phone.value = `+49${phone.value.replace(/\D/g, '').slice(1)}`;
  return { ...candidate, city, foundFor: relocated ? candidate.targetCity : undefined, category, website: official.origin, company: name || candidate.title.slice(0, 160) || hostKey(official), email, phone };
}
