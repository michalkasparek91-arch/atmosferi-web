import fs from 'node:fs';import assert from 'node:assert/strict';
const s=fs.readFileSync('start.html','utf8');
assert(s.includes('data-group="need"')&&s.includes('name="email"')&&s.includes('name="message"'));
assert(!s.includes('data-group="budget"')&&!s.includes('Budget, optional')&&!s.includes('picked("budget")'));
assert(s.includes('budget: ""')&&s.includes('AtmosferiInquiry.send('));
assert(s.includes('data-i18n-langs="en,de,cs,fr"'));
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

console.log('Start form QA passed: no budget field, inquiry request maintained.');