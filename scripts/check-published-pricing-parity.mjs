import fs from 'node:fs';
import assert from 'node:assert/strict';

// Check what the public price page ACTUALLY promises before publishing
// localized articles. SEO editorial pages may not invent other package prices.
const read=file=>fs.readFileSync(file,'utf8');
const pricing=read('pricing.html');
const guide=read('kolik-stoji-web-pro-architekta.html');
const cs=read('web-pro-developersky-projekt.html');
const en=read('property-development-websites-and-visualisations.html');
const de=read('projektwebsite-bautraeger-3d-visualisierung.html');

const packages=[
  {name:'Portfolio',price:'€3,000',cs:'3 000 €'},
  {name:'Practice',price:'€4,900',cs:'4 900 €'},
  {name:'Launch',price:'€8,900',cs:'8 900 €'}
];
for(const {name,price,cs:amount} of packages){
  const cardPattern='<h3>'+name+'</h3>';
  const position=pricing.indexOf(cardPattern);
  assert(position>=0,'public pricing missing package '+name);
  const next=pricing.indexOf('</article>',position);
  assert(next>position,'pricing card incomplete: '+name);
  const card=pricing.slice(position,next);
  assert(card.includes('<strong>'+price+'</strong>'),'public price mismatch: '+name);
  assert(guide.includes('<tr><td>'+name+'</td><td>'+amount+'</td>'),
    'Czech pricing guide must match public '+name+' price');
}
assert(guide.includes('dateModified":"2026-11-30"'),'price guide update date');
for(const old of ['<tr><td>Practice</td><td>7 000 €','<tr><td>Launch</td><td>15 000 €']){
  assert(!guide.includes(old),'outdated price must not be published: '+old);
}
assert(guide.includes('CGI a složité CRM integrace se oceňují zvlášť'),
  'developer Launch cannot promise CGI or CRM integration in base package');
assert(guide.includes('href="web-pro-developersky-projekt.html"'),
  'pricing article needs conversion path to the appropriate service');
assert(pricing.includes('Visuals &amp; CRM integrations priced separately'),
  'official pricing must continue to distinguish CGI and CRM scope');

for(const [locale,html,amount] of [
  ['cs',cs,'8 900 €'],['en',en,'€8,900'],['de',de,'8.900 €']
]){
  assert(html.includes(amount),locale+': explicit developer Launch price');
  assert(html.includes('pricing.html'),locale+': public pricing reference');
}
assert(cs.includes('od 3 000 €')&&cs.includes('od 400 €'),
  'Czech page distinguishes portfolio from still CGI');
assert(en.includes('€3,000')&&en.includes('€400'),
  'English page distinguishes portfolio from still CGI');
assert(de.includes('3.000 €')&&de.includes('400 €'),
  'German page distinguishes portfolio from still CGI');
assert(cs.includes('CRM integrace nejsou v balíčku Launch automaticky zahrnuté'),
  'Czech page must keep CRM integrations separate');
assert(en.includes('complex CRM integrations are quoted separately'),
  'English page must keep CRM integrations separate');
assert(de.includes('komplexe CRM-Anbindungen werden separat angeboten'),
  'German page must keep CRM integrations separate');

console.log('Public pricing parity OK: Portfolio €3,000; Practice €4,900; Launch €8,900; CGI €400 and optional CRM accurately separated in CS/EN/DE.');
