import fs from 'node:fs';import assert from 'node:assert/strict';
const s=fs.readFileSync('start.html','utf8');
assert(s.includes('data-group="need"')&&s.includes('name="email"')&&s.includes('name="message"'));
assert(!s.includes('data-group="budget"')&&!s.includes('Budget, optional')&&!s.includes('picked("budget")'));
assert(s.includes('budget: ""')&&s.includes('AtmosferiInquiry.send('));
assert(s.includes('data-i18n-langs="en,de,cs,fr,nb"'));
const contact=fs.readFileSync('contact.html','utf8');
const site=fs.readFileSync('assets/site.js','utf8');
assert(!contact.includes('data-choice-group="budget"')&&!contact.includes('name="budget"')&&!contact.includes('Budget range'),
  'legacy contact form must not suggest a five-figure minimum budget');
assert(site.includes("budget: ''")&&!site.includes("form.querySelector('[name=\"budget\"]')"),
  'legacy contact submission must work without the removed budget input');
assert(s.includes('var pricingPackage = from === "web" && /^(portfolio|practice|launch)$/.test(offerCandidate)'),
  'form must validate the pricing offer instead of accepting arbitrary URL content');
assert(s.includes('pricing_package: pricingPackage || undefined'),
  'successful brief submissions must retain coarse pricing interest in existing database details');
assert(s.includes('Pricing card: " + pricingPackage')&&s.includes('AtmosferiInquiry.send('),
  'the saved enquiry message must disclose which pricing card generated it');

const nb=fs.readFileSync('assets/start-i18n-nb.js','utf8');
const coreI18n=fs.readFileSync('assets/i18n.js','utf8');
const inquiry=fs.readFileSync('assets/inquiry.js','utf8');
const formScripts=[...s.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)].map(m=>m[1]);
const norwegianIndex=formScripts.findIndex(url=>url.startsWith('assets/start-i18n-nb.js?v='));
const i18nIndex=formScripts.findIndex(url=>url.startsWith('assets/i18n.js?v='));
assert(norwegianIndex >= 0 && i18nIndex > norwegianIndex,
 'Norwegian form dictionary must load once before the shared language logic');
assert(coreI18n.includes('nb: "NO"') && coreI18n.includes('nb: "Norsk bokmål"'), 'Norsk switcher must be recognizable');
const dictWindow={};
new Function('window',fs.readFileSync('assets/start-i18n.js','utf8'))(dictWindow);
new Function('window',nb)(dictWindow);
for(const key of Object.keys(dictWindow.I18N_DICT.de)){
 assert(dictWindow.I18N_DICT.nb[key], 'Untranslated Norwegian form text: '+key);
}
assert(inquiry.includes("nb: { sending:"), 'Server response messages must also be Norwegian');
assert(contact.includes('class="choice" data-service="viz"'), 'Translation-neutral visualisation choice');
assert(site.includes('source: contactEnquirySource(visualSelected, !!projectType, from)'),
 'Contact submission must classify its service');
const match=site.match(/function contactEnquirySource\([^)]*\) \{[\s\S]*?\n  \}/);
assert(match, 'Missing reusable source classifier');
const source=new Function(match[0]+'; return contactEnquirySource;')();
for(const [v,selected,from,expected] of [
 [true,true,'','visuals-contact'], [true,true,'web','visuals-contact'],
 [false,true,'viz','websites-contact'], [false,false,'viz','visuals-contact'],
 [false,false,'web','websites-contact'],[false,false,'','websites-contact']
]) assert.equal(source(v,selected,from),expected, 'Visualisation/web contact source must reflect explicit intent');
console.log('Norwegian form and contact-service classifier regression passed.');
console.log('Start form QA passed: no budget field, inquiry request maintained.');