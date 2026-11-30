import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readContact, findSiteContact } from './lib/business-lead-web.mjs';

const page = (html, url = 'https://angmobygg.se/') => readContact(html, new URL(url));

test('addresses hidden by mail encoders and glued labels are read', () => {
  assert.deepEqual(page('<a href="javascript:;" data-enc-email="crgre[at]ngifreivpr.rh">x</a>', 'https://atvservice.eu/').emailOptions.map(e => e[0]), ['peter@atvservice.eu']);
  assert.deepEqual(page('<p><span>MEJL</span><strong>info@angmobygg.se</strong></p>').emailOptions.map(e => e[0]), ['info@angmobygg.se']);
  assert.deepEqual(page('<p>Skriv till vasb[at]pbzcnal.pbz</p>', 'https://angmobygg.se/').emailOptions.length + page('<p>Skriv till vasb[at]pbzcnal.pbz</p>').looseEmails.length, 0,
    'ROT13 of an unrelated domain is ignored');
});

test('another domain or a free mailbox is kept only as a fallback, never a hosting or template address', () => {
  const d = page('<p>E-post: post@bet-as.no · Tlf 55 00 00 00</p><a href="mailto:support@loopia.se">x</a><p>user@domain.com</p>', 'https://www.bergenelektroteam.no/kontakt-oss/');
  assert.deepEqual(d.emailOptions, []);
  assert.deepEqual(d.looseEmails.map(e => e[0]), ['post@bet-as.no']);
  assert.deepEqual(page('<p>radulovic.miljan@yahoo.com</p>', 'http://www.x-gym.rs/').looseEmails.map(e => e[0]), ['radulovic.miljan@yahoo.com']);
  assert.deepEqual(page('<footer>Webbyrå: hello@solidlab.ai</footer>', 'https://gullvask.no/').looseEmails, []);
});

test('contact pages are recognised in Nordic, Serbian and Cyrillic spellings', () => {
  const links = page('<a href="/kontakta-oss">Kontakta oss</a><a href="/o-nama">O nama</a><a href="/%D0%BA%D0%BE%D0%BD%D1%82%D0%B0%D0%BA%D1%82">x</a><a href="/blog">Blogg</a>', 'https://firma.rs/')
    .contactLinks.map(l => l.pathname);
  assert.deepEqual(links, ['/kontakta-oss', '/o-nama', '/%D0%BA%D0%BE%D0%BD%D1%82%D0%B0%D0%BA%D1%82']);
});

test('a catalogue business uses its fallback address, a search lead does not', async () => {
  const pages = { 'https://xk.no/': '<a href="/kontakt-oss">Kontakt oss</a>', 'https://xk.no/kontakt-oss': '<a href="mailto:post@xkmp.no">post@xkmp.no</a> Tlf 22 00 00 00' };
  const read = async url => pages[url.href] ? { status: 200, url, body: pages[url.href] } : { status: 404, url, body: '' };
  const base = { country: 'NO', type: 'zrobee', targetCity: '', searchTerm: '', title: 'XK', contactPaths: ['/kontakt'] };
  const catalog = { ...base, url: new URL('https://xk.no/'), trustCatalog: true };
  const lead = await findSiteContact(catalog, { read, classify: () => ({ term: '' }), parse: async (html, url) => readContact(html, url) });
  assert.equal(lead.email.value, 'post@xkmp.no');
  const search = { ...base, url: new URL('https://xk.no/'), job: true };
  const other = await findSiteContact(search, { read, classify: () => ({ term: '' }), parse: async (html, url) => readContact(html, url) });
  assert.notEqual(other?.email?.value, 'post@xkmp.no');
});
