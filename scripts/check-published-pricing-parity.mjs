import fs from 'node:fs';
import assert from 'node:assert/strict';

// Commercial SEO copy must not invent a high minimum for an individually
// scoped studio or residential project. One genuine compact entry price,
// then a conversation about the actual scope.
const read=file=>fs.readFileSync(file,'utf8');
const pricing=read('pricing.html');
const guides=[
  {file:'kolik-stoji-web-pro-architekta.html',lang:'cs',portfolio:'Od 2 400 €',tailored:'Individuální nabídka'},
  {file:'architecture-studio-website-cost-scope-guide.html',lang:'en',portfolio:'From €2,400',tailored:'Tailored quote'},
  {file:'website-kosten-architekturbuero.html',lang:'de',portfolio:'Ab 2.400 €',tailored:'Individuelles Angebot'}
];
const services=[
  {file:'web-pro-developersky-projekt.html',lang:'cs',entry:'od 2 400 €',tailored:'Developerské weby nacením individuálně podle rozsahu',cgi:'od 400 €'},
  {file:'property-development-websites-and-visualisations.html',lang:'en',entry:'€2,400 for a compact architecture website',tailored:'quoted individually according to scope',cgi:'€400'},
  {file:'projektwebsite-bautraeger-3d-visualisierung.html',lang:'de',entry:'ab 2.400 €',tailored:'nach dem tatsächlichen Umfang individuell angeboten',cgi:'ab 400 €'}
];

const cardNames=['Portfolio','Practice','Launch'];
for(const name of cardNames){
  const pos=pricing.indexOf('<h3>'+name+'</h3>');
  assert(pos>=0,'pricing missing '+name+' card');
  const end=pricing.indexOf('</article>',pos);
  assert(end>pos,'pricing '+name+' card missing end');
  const card=pricing.slice(pos,end);
  if(name==='Portfolio') assert(card.includes('<strong>€2,400</strong>'),
    'compact portfolio starts at the agreed approachable website entry');
  else assert(card.includes('<strong class="p-card__quote">Tailored quote</strong>'),
    name+': do not scare away smaller projects with an unqualified high minimum');
}
assert.equal((pricing.match(/class="p-card__quote"/g)||[]).length,2,
  'studio and developer offerings are individually quoted');
assert(pricing.includes('<strong>€400</strong>'),'separate CGI starting price stays published');
assert(pricing.includes('complex integrations are priced separately'),
  'avoid promising full CGI / CRM scope in the entry price');
for(const old of ['€3,000','€4,900','€8,900','€7,000','€15,000'])
  assert(!pricing.includes(old),'obsolete high website price on pricing page: '+old);

for(const {file,lang,portfolio,tailored} of guides){
  const source=read(file);
  assert(source.includes('dateModified":"2026-11-30"'),lang+': accurate revision date');
  assert(source.includes('<tr><td>Portfolio</td><td>'+portfolio+'</td>'),lang+': compact portfolio price');
  for(const name of ['Practice','Launch'])
    assert(source.includes('<tr><td>'+name+'</td><td>'+tailored+'</td>'),lang+': '+name+' must be scope-based');
  for(const old of [
    '3 000 €','4 900 €','8 900 €','7 000 €','15 000 €',
    '€3,000','€4,900','€8,900','€7,000','€15,000',
    '3.000 €','4.900 €','8.900 €','7.000 €','15.000 €'
  ]) assert(!source.includes(old),lang+': stale/high public website entry '+old);
}
for(const {file,lang,entry,tailored,cgi} of services){
  const html=read(file);
  assert(html.includes('pricing.html'),lang+': retain public pricing link');
  assert(html.includes(entry),lang+': low entry price for compact portfolio');
  assert(html.includes(tailored),lang+': no published price minimum for large development');
  assert(html.includes(cgi),lang+': keep separate still rendering price');
}
assert(read('kolik-stoji-web-pro-architekta.html').includes('href="web-pro-developersky-projekt.html"'),
  'Czech pricing guide offers relevant service path');
assert(read('architecture-studio-website-cost-scope-guide.html').includes('href="property-development-websites-and-visualisations.html"'),
  'English pricing guide offers relevant service path');
assert(read('website-kosten-architekturbuero.html').includes('href="projektwebsite-bautraeger-3d-visualisierung.html"'),
  'German pricing guide offers relevant service path');

console.log('Public pricing consistent: compact portfolio from €2,400; studio and developer websites individually quoted; still CGI from €400 in CS/EN/DE.');
