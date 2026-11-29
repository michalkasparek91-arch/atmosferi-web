import {renderOutcomes} from './outcomes.js';
const el=id=>document.getElementById(id);
const countries={CZ:'Česko',SK:'Slovensko',AT:'Rakousko',HU:'Maďarsko',US:'USA'};
let catalog,working=false;
async function api(path,body) {
  const r=await fetch(path,body?{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined);
  const data=await r.json();if(!r.ok) throw Error(data.error);return data;
}
function text(tag,value){const a=document.createElement(tag);a.textContent=value;return a;}
function options(id,values){el(id).replaceChildren(...values.map(([key,label])=>new Option(label,key)));}
function services(){
  const group=el('group').value;
  options('service',[['','Všechny podkategorie'],...catalog.categories.filter(c=>!group || c.category===group).map(c=>[c.id,c.name])]);
  el('keyword').disabled=!el('service').value;
}
function sourceMode(){
  const item=catalog.native.find(i=>i.id===el('native').value);
  options('mode',[['preview','Místní běh bez zápisu do CRM'],['write','Zápis do Zrobee']].filter(([mode])=>Array.isArray(item?.[mode])));
  el('native-hint').textContent=(item?.id==='osm-services'?'Originál zpracovává vlastní frontu. ':'Originál použije vlastní mapování oborů a uloženou pozici. ')+
    (catalog.envReady?'':'Na tomto PC chybí .env projektu Zrobee pro režim zápisu.');
}
function mode(){
  const native=el('type').value==='native';
  el('search-fields').hidden=native;el('native-fields').hidden=!native;el('city').required=!native;
}
async function mutate(body){
  if(working)return;
  working=true;
  try{await api('/api/profiles',body);el('message').textContent=body.action==='save'?'Profil je uložený.':'Změna uložena.';await refresh();}
  catch(e){el('message').textContent=e.message;}
  finally{working=false;}
}
function button(label,action){const b=text('button',label);b.type='button';b.className='button secondary';b.onclick=action;return b;}
function row(p){
  const c=p.config,native=catalog.native.find(n=>n.id===c.native);
  const item=document.createElement('article');item.className='profile';
  const left=document.createElement('div');left.append(text('h3',p.name));
  const path=c.native?(native?.title || c.native)+' · '+(c.mode==='write'?'Zápis do Zrobee':'Místní náhled'):
    [countries[c.country],c.city,c.engine,p.done+' / '+p.total+' dokončených dotazů',p.results+' kontaktů',p.enabled?'Běží':p.done===p.total?'Dokončeno':'Pozastaveno'].join(' · ');
  left.append(text('p',path));if(p.message)left.append(text('small',p.message));
  const actions=document.createElement('div');actions.className='row-buttons';
  const act=p.enabled?'pause':p.total && p.done===p.total?'repeat':'start';
  const start=button(p.enabled?'Pozastavit':act==='repeat'?'Nový průchod':c.mode==='write'?'Spustit zápis do Zrobee':'Spustit',()=>mutate({action:act,id:p.id}));
  start.disabled=!!native && (!catalog.denoReady || (c.mode==='write' && !catalog.envReady) || !native.available);
  actions.append(start);
  if(!native){const csv=text('a','Stáhnout CSV');csv.href='/profiles/'+p.id+'.csv';csv.className='button secondary';actions.append(csv);}
  item.append(left,actions);return item;
}
async function refresh(){
  const data=await api('/api/profiles');
  el('profile-count').textContent=data.profiles.length;el('result-count').textContent=data.profiles.reduce((n,p)=>n+p.results,0);el('error-count').textContent=data.errors;
  el('native-count').textContent=data.nativeInserted ?? '—';
  el('profiles').replaceChildren(...(data.profiles.length?data.profiles.map(row):[text('p','Zatím tu není žádný profil. Vyber zdroj a ulož první konfiguraci níže.')]));
  renderOutcomes(el('outcomes'),data.outcomes,'',data.webChecks);
  const labels={nativeRunning:'Běží',done:'Dokončeno',page:'Stránka zpracována',failed:'Chyba',interrupted:'Přerušeno'};
  el('runs').replaceChildren(...data.runs.map(r=>{const li=text('li',r.name+' · '+(labels[r.status] || r.status));
    li.append(text('small',new Date(r.at).toLocaleString('cs-CZ')+' · '+r.detail));
    if(r.sourceTotals && Object.keys(r.sourceTotals).length)li.append(text('small','Poslední stav zdroje · '+Object.entries(r.sourceTotals).map(([k,v])=>({processed:'Zpracováno',inserted:'Vloženo',merged:'Sloučeno',skipped:'Přeskočeno'})[k]+' '+v).join(' · ')));
    return li;}));
  if(!data.runs.length)el('runs').append(text('li','Po spuštění profilu se zde zobrazí jeho průběh.'));
}
async function init(){
  catalog=await api('/api/library');const groups=[...new Set(catalog.categories.map(c=>c.category))];
  el('coverage').textContent=catalog.categories.length+' podkategorií v '+groups.length+' kategoriích · '+catalog.native.length+' původních zdrojů';
  options('country',catalog.countries.map(c=>[c,countries[c]]));options('group',[['','Všechny kategorie'],...groups.map(g=>[g,g])]);services();
  options('native',catalog.native.filter(n=>n.available).map(n=>[n.id,n.country+' · '+n.title]));sourceMode();mode();
  el('type').onchange=mode;el('native').onchange=sourceMode;el('group').onchange=services;el('service').onchange=()=>{el('keyword').disabled=!el('service').value;};
  el('editor').onsubmit=e=>{e.preventDefault();const value=id=>el(id).value;
    void mutate({action:'save',name:value('name'),...(value('type')==='native'?{native:value('native'),mode:value('mode')}:
      {country:value('country'),city:value('city'),engine:value('engine'),group:value('group'),service:value('service'),keyword:el('keyword').disabled?'':value('keyword')})});};
  el('save').disabled=false;await refresh();
  setInterval(()=>{if(!document.hidden && !working)refresh().catch(e=>{el('message').textContent=e.message;});},12000);
}
init().catch(e=>{el('message').textContent=e.message;});
