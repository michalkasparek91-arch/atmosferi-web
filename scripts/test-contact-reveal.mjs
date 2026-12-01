import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readContact, revealEmails, scriptStrings, foreignDomain, findSiteContact } from './lib/business-lead-web.mjs';
import { classifyLeadTerm } from './lib/business-lead-taxonomy.mjs';

const site = new URL('https://www.beispiel-agentur.de/impressum');
const cf = email => { const key = 0x42; return key.toString(16) + [...Buffer.from(email)].map(b => (b ^ key).toString(16).padStart(2, '0')).join(''); };

test('published role mailbox on a separate domain needs a business contact block',()=>{
  const text='Spitzweg 7 · 97270 Kist · Tel.: 09306 3899276 · E-Mail: info@cjugu.eu';
  const page=new URL('https://jugu-werbeagentur.de/kontakt/');
  assert.equal(readContact('<p>'+text+'</p>',page).email[0],'info@cjugu.eu');
  assert.equal(readContact('<p>'+text.replace('Tel.:','Fon:')+'</p>',page).email[0],'info@cjugu.eu');
  assert.equal(readContact('<p>Datenschutzbeauftragter: '+text+'</p>',page).email[0],'');
  assert.equal(readContact('<p>E-Mail: info@cjugu.eu</p>',page).email[0],'');
});

test('Cloudflare email protection is decoded', () => {
  const html = `<p>E-Mail: <a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="${cf('info@beispiel-agentur.de')}">[email&#160;protected]</a></p>`;
  assert.equal(readContact(html, site).email[0], 'info@beispiel-agentur.de');
  const link = `<a href="/cdn-cgi/l/email-protection#${cf('hallo@beispiel-agentur.de')}">Schreiben Sie uns</a>`;
  assert.equal(readContact(link, site).email[0], 'hallo@beispiel-agentur.de');
});

test('Joomla 5 hidden mail and legacy cloaking script are decoded', () => {
  const j5 = `<p>eMail: <joomla-hidden-mail is-link="1" first="${Buffer.from('info').toString('base64')}" last="${Buffer.from('beispiel-agentur.de').toString('base64')}">Diese E-Mail-Adresse ist vor Spambots geschützt!</joomla-hidden-mail></p>`;
  assert.equal(readContact(j5, site).email[0], 'info@beispiel-agentur.de');
  const legacy = `<span id="cloak1">Diese E-Mail-Adresse ist vor Spambots geschützt!</span><script type='text/javascript'>
    document.getElementById('cloak1').innerHTML = '';
    var prefix = '&#109;a' + 'i&#108;' + '&#116;o';
    var path = 'hr' + 'ef' + '=';
    var addy1 = '&#105;nf&#111;' + '&#64;';
    addy1 = addy1 + 'b&#101;isp&#105;el-agentur' + '&#46;' + 'd&#101;';
    document.getElementById('cloak1').innerHTML += '<a ' + path + '\\'' + prefix + ':' + addy1 + '\\'>' + addy1 + '<\\/a>';
  </script>`;
  assert.equal(readContact(legacy, site).email[0], 'info@beispiel-agentur.de');
});

test('script concatenation never executes code', () => {
  assert.deepEqual(scriptStrings("var a = 'x' + alert(1); var b = 'kon' + 'takt'"), ['kontakt']);
});

test('reversed text and spelled-out addresses', () => {
  const rtl = `<span style="unicode-bidi:bidi-override; direction: rtl;">ed.rutnega-leipsieb@ofni</span>`;
  assert.equal(readContact(rtl, site).email[0], 'info@beispiel-agentur.de');
  assert.equal(readContact('<p>Mail: info at beispiel-agentur dot de</p>', site).email[0], 'info@beispiel-agentur.de');
  assert.equal(readContact('<p>Mail: info @ beispiel-agentur.de</p>', site).email[0], 'info@beispiel-agentur.de');
});

test('phone labels used in German imprints', () => {
  assert.equal(readContact('<p>T +49 (0) 2204 96 39 10<br>F +49 (0) 2204 96 39 17</p>', site).phone, '+492204963910');
  assert.equal(readContact('<p>Fon: 0221 / 123 456</p>', site).phone, '0221 123 456');
  assert.equal(readContact('<p>Tel 040 123 4567</p>', site).phone, '040 123 4567');
  assert.equal(readContact('<p>Telefax: 040 999 999</p>', site).phone, '');
});

test('pages without obfuscation are untouched', () => {
  const html = '<p>Hallo</p><script>var a = 1 + 2;</script>';
  assert.equal(revealEmails(html), html);
});

test('foreign country-code domains are skipped without a request', async () => {
  assert.equal(foreignDomain(new URL('https://www.denik.cz/x'), 'DE'), true);
  assert.equal(foreignDomain(new URL('https://agentur.at/'), 'DE'), false);
  assert.equal(foreignDomain(new URL('https://studio.io/'), 'DE'), false);
  assert.equal(foreignDomain(new URL('https://firma.com/'), 'DE'), false);
  const candidate = { url: new URL('https://www.idnes.cz/'), country: 'DE', type: 'marketing', targetCity: 'Köln', searchTerm: 'Werbeagentur', contactPaths: ['/kontakt'] };
  assert.equal(await findSiteContact(candidate, { read: () => assert.fail('requested') }), null);
  assert.equal(candidate.webOutcome, 'country');
});

test('agency descriptors such as Webagentur are recognised', () => {
  for (const text of ['mv-soft Ltd. - Webagentur, Webprogrammierung', 'Ihre Internetagentur aus Köln', 'fairkehr: Die Agentur für Nachhaltigkeitskommunikation', 'Full-Service-Agentur für Mittelstand', 'Designagentur Berlin'])
    assert.ok(classifyLeadTerm('marketing', 'Marketingagentur', text), text);
  for (const text of ['Reisebüro und Online-Buchung', 'Eventagentur für Hochzeiten', 'Immobilienmakler Ratingen'])
    assert.equal(classifyLeadTerm('marketing', 'Marketingagentur', text), null, text);
});

test('anti-spam markers in the mailbox name are removed', () => {
  assert.equal(readContact('<p>E-Mail: mail-kein-spam@beispiel-agentur.de</p>', site).email[0], 'mail@beispiel-agentur.de');
});
