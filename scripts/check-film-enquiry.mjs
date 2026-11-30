import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const filmPage = fs.readFileSync("films.html","utf8");
const startPage = fs.readFileSync("start.html","utf8");
const langScript = fs.readFileSync("assets/i18n.js","utf8");
const target = 'href="start.html?from=film"';
const languageScriptVersions = [];
for (const file of ["index.html","films.html","work.html","pricing.html","websites.html","start.html"]) {
  const page=fs.readFileSync(file,"utf8");
  const scripts=[...page.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)]
    .map(match=>match[1]).filter(url=>url.startsWith("assets/i18n.js?v="));
  assert.equal(scripts.length,1,file+": must load exactly one versioned language script");
  languageScriptVersions.push(scripts[0]);
}
assert.equal(new Set(languageScriptVersions).size,1,
  "Every primary page must load the same translated enquiry-link version");

assert.equal(filmPage.split(target).length-1,3,"All film-page CTAs must preselect film");
assert(!filmPage.includes('href="start.html?from=viz"'),"Do not offer the wrong service from the film page");
assert(startPage.includes('["viz", "web", "film", "guides"].includes(query.get("from"))'),
  "Keep a bounded list of non-PII form presets");
assert(startPage.includes('from === "film" ? "Film or 360° tour"'),
  "Film preset selects the right chip, not visualisation");
assert(startPage.includes('pricing_package: pricingPackage || undefined'),
  "Existing offer attribution must survive");
const inline = startPage.match(/<script>\s*(\(function \(\) \{[\s\S]*?\}\)\(\);)\s*<\/script>/);
assert(inline && inline[1],"Actual enquiry form handler must remain available");

async function submit(path, lang) {
  let payload, handler;
  const buttons = ["Website","Visualisation","Film or 360° tour","Not sure yet"].map(value => ({
    value, selected: false,
    getAttribute(key) { return key === "data-value" ? this.value : key === "aria-pressed" ? String(this.selected) : null; },
    setAttribute(key, value) { if (key === "aria-pressed") this.selected = value === "true"; }
  }));
  const resultClasses = new Set();
  const form = {
    querySelectorAll(selector) {
      if (selector === ".s-chips") return [{getAttribute:()=> "true", addEventListener() {}}];
      if (selector === '[data-group="need"] [aria-pressed="true"]') return buttons.filter(b=>b.selected);
      return [];
    },
    querySelector(selector) {
      if (selector.startsWith('[data-group="need"] [data-value=')) {
        const value = selector.match(/data-value="([^"]+)"/)?.[1];
        return buttons.find(b => b.value === value) || null;
      }
      if (selector === '[type="submit"]') return {disabled:false};
      if (selector === ".s-done") return {focus() {}};
      return null;
    },
    addEventListener(event, callback) { if (event === "submit") handler = callback; },
    elements: { email:{focus() {}},message:{focus() {}} },
    classList: { add:value=>resultClasses.add(value),contains:value=>resultClasses.has(value) }
  };
  class FakeFormData {
    get(key) {
      return {name:"Visitor",email:"sample@example.org",
        message:"Architectural film or immersive 360 tour for a new residential project",
        website:""}[key] || "";
    }
  }
  const doc = {referrer:"",documentElement:{lang},getElementById(id) {
    return id === "brief" ? form : id === "briefStatus" ? {textContent:"",className:""} : {href:""};
  }};
  const transport = {send:async value=>{payload=value;return {ok:true};},t:key=>key};
  vm.runInNewContext(inline[1], {
    document:doc,location:{search:path,pathname:"/start.html",origin:"https://www.atmosferi.com"},
    URLSearchParams,FormData:FakeFormData,AtmosferiInquiry:transport,Date,Array
  },{timeout:1000});
  assert.equal(typeof handler,"function","Submission handler must be bound");
  const preset = buttons.filter(b=>b.selected).map(b=>b.value);
  await handler({preventDefault() {}});
  assert(resultClasses.has("is-done"),"Mocked successful submission gets confirmation");
  return {preset,payload};
}

for (const lang of ["en","cs","de","fr","nb"]) {
  const film = await submit("?lang="+lang+"&from=film&via=guides_visualisation",lang);
  assert.deepEqual(film.preset,["Film or 360° tour"],"Film must be preselected for "+lang);
  assert.equal(film.payload.mode,"viz","Film remains in visual services, not websites");
  assert.equal(film.payload.details.from,"film");
  assert.equal(film.payload.details.language,lang);
  assert.equal(film.payload.details.via,"guides_visualisation");
  assert.deepEqual(Array.from(film.payload.details.needs),["Film or 360° tour"]);
}
for (const [from,need,mode] of [["viz","Visualisation","viz"],["web","Website","web"]]) {
  const old = await submit("?from="+from+"&offer=portfolio","en");
  assert.deepEqual(old.preset,[need],"Previously working form preset must remain unchanged");
  assert.equal(old.payload.mode,mode);
  assert.equal(old.payload.details.from,from);
}
const invalid = await submit("?from=film%40other.example&via=name%40example.com","en");
assert.deepEqual(invalid.preset,[],"Never trust arbitrary unlisted prefill values");
assert.equal(invalid.payload.details.from,"");
assert.equal(invalid.payload.details.via,undefined);

const helper=langScript.match(/  function syncInquiryLinks\(lang\) \{[\s\S]*?\n  \}/);
assert(helper,"Translation layer must carry language to forms");
const original = [
  "start.html?from=film",
  "start.html?from=web&offer=portfolio&via=guide_digital",
  "contact.html?via=guides_hub",
  "https://other.example/start.html?from=film",
  "pricing.html", "#film","mailto:info@atmosferi.com"
];
const links = original.map(href=>({
  href, getAttribute(key) { return key==="href" ? this.href : null; },
  setAttribute(key,value) { if(key==="href") this.href=value; }
}));
const localDocument={querySelectorAll: selector => selector==="a[href]" ? links : []};
const localWindow={location:{href:"https://www.atmosferi.com/films.html?lang=fr",origin:"https://www.atmosferi.com"}};
vm.runInNewContext(helper[0]+'; syncInquiryLinks("fr");',
  {document:localDocument,window:localWindow,URL},{timeout:1000});
for (const idx of [0,1,2]) {
  const target=new URL(links[idx].href,localWindow.location.href);
  assert.equal(target.searchParams.get("lang"),"fr","French locale must survive enquiry click");
}
assert.equal(new URL(links[0].href,localWindow.location.href).searchParams.get("from"),"film");
assert.equal(new URL(links[1].href,localWindow.location.href).searchParams.get("offer"),"portfolio");
assert.equal(new URL(links[1].href,localWindow.location.href).searchParams.get("via"),"guide_digital");
assert.equal(new URL(links[2].href,localWindow.location.href).searchParams.get("via"),"guides_hub");
for(let i=3;i<links.length;i++)assert.equal(links[i].href,original[i],"Unrelated/external URLs must remain unchanged");
assert(langScript.includes("syncInquiryLinks(lang);"),"Language links must update on actual language selection");
assert(!helper[0].includes("fetch(") && !helper[0].includes("localStorage"),"No new tracking added");
console.log("Film/360 enquiry: 5 languages, correct service, previous presets and safe link propagation passed.");
