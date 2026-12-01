import fs from 'node:fs';
import assert from 'node:assert/strict';
const root='https://www.atmosferi.com/', org=root+'#org', site=root+'#website', founder=root+'#founder';
const read=p=>fs.readFileSync(p,'utf8');
const nodes=p=>[...read(p).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m=>{const v=JSON.parse(m[1]);return v['@graph']||[v]});
const home=nodes('index.html');
const business=home.find(n=>n['@id']===org);
assert(business&&business.name==='Atmosferi°'&&business.founder['@id']===founder,'stable business and founder identity');
assert(home.some(n=>n['@id']===site&&n['@type']==='WebSite'&&n.publisher['@id']===org),'website publisher');
assert(home.some(n=>n['@id']===founder&&n.name==='Michal Kašpárek'&&n.worksFor['@id']===org),'founder identity');
assert(read('contact.html').includes('Ing. arch. Michal Kašpárek'),'visible founder name');
assert(nodes('contact.html').some(n=>n['@id']===founder&&n.worksFor['@id']===org),'contact founder identity');
assert(nodes('studio.html').some(n=>n['@type']==='AboutPage'&&n.about['@id']===org),'studio identity');
const serviceFiles=["services.html","films.html","interactive-floor-plan-design-real-estate.html","architectural-visualisation-services-for-architects.html","architektonicke-vizualizace-pro-architekty.html","architekturvisualisierung-fuer-architekten.html","arkitekturvisualisering-for-arkitekter.html","visualisation-architecturale-pour-architectes.html","property-development-websites-and-visualisations.html","web-pro-developersky-projekt.html","projektwebsite-bautraeger-3d-visualisierung.html","site-web-programme-immobilier.html","nettsider-for-boligprosjekter.html","websites-for-architects.html","weby-pro-architekty.html","webdesign-fuer-architekten.html","nettsider-for-arkitekter.html","creation-site-web-pour-architectes.html"];
for(const p of serviceFiles){
 const svc=nodes(p).find(n=>n['@type']==='Service');
 assert(svc&&svc['@id']===root+p+'#service'&&svc.provider['@id']===org,p+': same business provider');
}
for(const entry of business.hasOfferCatalog.itemListElement){
 const s=entry.itemOffered;const p=s.url.slice(root.length);
 assert(serviceFiles.includes(p)&&nodes(p).some(n=>n['@id']===s['@id']),p+': catalog resolves to service');
}
const robots=read('robots.txt');
assert(/User-agent: \*\s*Allow: \//i.test(robots)&&!/^\s*Disallow:/im.test(robots),'public crawling remains allowed');
assert(robots.includes('Sitemap: '+root+'sitemap.xml'),'canonical sitemap advertised');
console.log('Entity graph: business, website, founder and localized service providers consistent.');

const studio=read('studio.html'), work=read('work.html');
for(const page of ['index.html','studio.html','contact.html']){
 const p=nodes(page).find(n=>n['@id']===founder);
 assert(p&&p.url===root+'studio.html#founder',page+': stable public founder profile URL');
}
assert(studio.includes('id="founder"')&&studio.includes('Ing. arch. Michal Kašpárek')&&studio.includes('more than a decade of experience in architectural imagery'),'Visible founder profile');
assert(studio.includes('fictional demonstrations, not commissioned client references'),'No fabricated web client references');
assert(studio.includes('href="work.html"')&&studio.includes('href="index.html#visuals"'),'Portfolio evidence links');
assert(work.includes('The studios and projects are fictional')&&work.includes('href="index.html#visuals"'),'Demo disclosure');
assert(read('architecture-website-and-visualisation-partner-guide.html').includes('href="studio.html#founder"'),'Buying guide visibly links author profile');
const profileDict={};new Function('window',read('assets/founder-i18n.js'))(profileDict);
for(const lang of ['de','cs'])assert(profileDict.I18N_DICT[lang]['Meet the founder'],'Profile translation '+lang);
console.log('Public founder profile and transparent portfolio evidence: passed.');
