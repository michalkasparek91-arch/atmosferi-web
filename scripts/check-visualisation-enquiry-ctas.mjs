import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const pages = [
  ['architectural-visualisation-services-for-architects.html','en'],
  ['architektonicke-vizualizace-pro-architekty.html','cs'],
  ['architekturvisualisierung-fuer-architekten.html','de'],
  ['arkitekturvisualisering-for-arkitekter.html','nb'],
  ['visualisation-architecturale-pour-architectes.html','fr']
];
const host = 'https://www.atmosferi.com';
const formHtml = fs.readFileSync('start.html','utf8');
const inline = formHtml.match(/<script>\s*(\(function \(\) \{[\s\S]*?\}\)\(\);)\s*<\/script>/);
assert(inline && inline[1], 'The actual start form script must be available');

async function simulate(lang) {
  let payload, handler, selected = false;
  const classNames = new Set();
  const choice = {
    getAttribute: key => key === 'data-value' ? 'Visualisation' : key === 'aria-pressed' ? String(selected) : null,
    setAttribute: (key,value) => { if (key === 'aria-pressed') selected = value === 'true'; }
  };
  const button = {disabled:false};
  const form = {
    querySelectorAll: selector => selector === '.s-chips' ?
      [{getAttribute:()=> 'true',addEventListener() {}}] :
      selector === '[data-group="need"] [aria-pressed="true"]' ? (selected ? [choice] : []) : [],
    querySelector: selector => selector === '[data-group="need"] [data-value="Visualisation"]' ? choice :
      selector === '[type="submit"]' ? button : selector === '.s-done' ? {focus() {}} : null,
    addEventListener: (event,fn) => {if(event==='submit')handler=fn;},
    classList: {add:key=>classNames.add(key),contains:key=>classNames.has(key)},
    elements: {email:{focus() {}},message:{focus() {}}}
  };
  const document = {
    referrer:'',documentElement:{lang},
    getElementById:id=>id==='brief' ? form : id==='briefStatus' ? {textContent:'',className:''} : {href:''}
  };
  class FakeFormData {
    get(key) {
      return {name:'Test',email:'qa@example.com',
        message:'An architectural visualisation for review',website:''}[key] || '';
    }
  }
  const transport = {send:async value=>{payload=value;return {ok:true};},t:key=>key};
  vm.runInNewContext(inline[1],{
    document, location:{search:'?lang='+lang+'&from=viz&via=guides_visualisation',origin:host,pathname:'/start.html'},
    URLSearchParams,FormData:FakeFormData,AtmosferiInquiry:transport,Date,Array
  },{timeout:1000});
  assert(selected,'Visualisation must be preselected before sending');
  assert.equal(typeof handler,'function','Form handler must be bound');
  await handler({preventDefault() {}});
  assert.equal(payload.mode,'viz','Visualisation must not be stored as a website');
  assert.equal(payload.details.from,'viz','Persist the chosen service');
  assert.equal(payload.details.language,lang,'Persist the source language');
  assert.equal(payload.details.via,'guides_visualisation','Preserve safe editorial referral');
  assert.equal(Array.from(payload.details.needs).join(','),'Visualisation','Persist selected service chip');
  assert(classNames.has('is-done'),'Successful transport must display confirmation');
}

for(const [file,lang] of pages){
  const html=fs.readFileSync(file,'utf8');
  assert(html.includes('<html lang="'+lang+'">'),file+': source language mismatch');
  const expected='start.html?lang='+lang+'&amp;from=viz';
  assert.equal(html.split('href="'+expected+'"').length-1,5,file+': all 5 commercial CTAs must preselect visualisations');
  assert(!html.includes('href="start.html?lang='+lang+'"'),file+': no old unprefilled CTAs');
  for(const [,value] of html.matchAll(/href="(start\.html[^"]+)"/g)){
    const dest=new URL(value.replaceAll('&amp;','&'),host+'/');
    assert.equal(dest.searchParams.get('lang'),lang,file+': preserve the source language');
    assert.equal(dest.searchParams.get('from'),'viz',file+': preserve service preset');
  }
  if(lang==='de')assert(html.includes('href="contact.html?lang=de"'),'Keep the full German contact page in navigation');
  await simulate(lang);
}
console.log('Visualisation enquiry CTAs passed: 25 links and 5 language-specific mock submissions.');

const nbFile='arkitekturvisualisering-for-arkitekter.html';
const nbHtml=fs.readFileSync(nbFile,'utf8');
for(const [file,lang] of pages){
  const html=fs.readFileSync(file,'utf8');
  for(const [target,targetLang] of pages) assert(html.includes('hreflang="'+targetLang+'" href="'+host+'/'+target+'"'),file+': reciprocal visualisation alternate '+targetLang);
  assert(fs.readFileSync('sitemap.xml','utf8').includes('<loc>'+host+'/'+file+'</loc>'),file+': sitemap entry');
}
assert(nbHtml.includes('href="nettsider-for-arkitekter.html"'),'Norwegian website-service path');
assert(fs.readFileSync('services.html','utf8').includes('href="'+nbFile+'"'),'Norwegian visualisation service discoverable');
assert(nbHtml.includes('400 € per motiv'),'Norwegian starting-price parity');

const frFile='visualisation-architecturale-pour-architectes.html';
const frHtml=fs.readFileSync(frFile,'utf8');
assert(frHtml.includes('400 € par perspective'),'French starting-price parity');
assert(frHtml.includes('href="films.html?lang=fr"'),'French film and tour path');
assert(fs.readFileSync('services.html','utf8').includes('href="'+frFile+'"'),'French visualisation service discoverable');
