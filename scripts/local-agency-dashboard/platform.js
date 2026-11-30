const $=id=>document.getElementById(id);
const fmt=n=>Number(n||0).toLocaleString('cs-CZ');
const pct=(n,d=1)=>(n*100).toLocaleString('cs-CZ',{maximumFractionDigits:d})+' %';
const region=new Intl.DisplayNames('cs',{type:'region'});
const countryLabel=c=>{try{return region.of(c);}catch{return c;}};
const node=(tag,value,cls)=>{const el=document.createElement(tag);if(value!=null)el.textContent=value;if(cls)el.className=cls;return el;};
const ago=at=>{if(!at)return 'zatím nikdy';const s=Math.max(0,Math.round((Date.now()-at)/1000));
  return s<60?'před '+s+' s':s<3600?'před '+Math.round(s/60)+' min':s<172800?'před '+Math.round(s/3600)+' h':new Date(at).toLocaleDateString('cs-CZ');};
const line=(done,total)=>{const w=node('span',null,'line'),f=node('span');f.style.setProperty('width',(total?Math.min(100,done/total*100):0).toFixed(2)+'%');w.append(f);return w;};
// Two-layer progress: green = already in the Zrobee admin, orange underneath = including downloads not yet in the admin.
const dual=(admin,all,total)=>{const w=node('span',null,'line dual'),o=node('span',null,'all'),g=node('span',null,'admin');
  const pct=v=>(total?Math.min(100,v/total*100):0).toFixed(2)+'%';o.style.setProperty('width',pct(all));g.style.setProperty('width',pct(admin));
  w.append(o,g);w.title=fmt(admin)+' v adminu · '+fmt(all)+' i se staženými';return w;};
const split=(all,admin)=>{const c=node('span',null,'split');c.append(node('span',fmt(all)),node('small',fmt(admin)+' v adminu','muted'));return c;};
const host=url=>{try{return new URL(url).hostname.replace(/^www\./,'');}catch{return url||'';}};
const store={get(k){try{return localStorage.getItem(k);}catch{return null;}},set(k,v){try{localStorage.setItem(k,v);}catch{}}};

const params=new URLSearchParams(location.search);
let project=['Atmosferi','Zrobee'].includes(params.get('project'))?params.get('project'):store.get('project')==='Zrobee'?'Zrobee':'Atmosferi';
let data,busy=false,saving=false,pendingRefresh=false;
const opened=new Set(JSON.parse(store.get('openedCountries')||'null')||[]);
const tabs=new Map();
const states={run:'Sbírá',queue:'Ve frontě',done:'Hotovo',off:'Vypnuto',warn:'Vyžaduje pozornost',empty:'Bez plánu'};
const termLabel=t=>t==='Overture Places'?'Firemní katalogy':t;

/* ---------- header ---------- */
function renderHead(){
  const info=data.projects[project],view=data.view;
  for(const b of $('projects').querySelectorAll('button')){
    const p=data.projects[b.dataset.project],sel=b.dataset.project===project;
    b.setAttribute('aria-selected',String(sel));b.tabIndex=sel?0:-1;
    b.querySelector('.dot').className='dot '+(!p.on?'off':['working','finishing'].includes(p.phase)?'on':['offline','error'].includes(p.phase)?'warn':'idle');
  }
  $('power').checked=info.on;
  let text;
  if(!info.on)text='Vypnuto';
  else if(!info.countries.length)text='Zapnuto · nevybrána žádná země';
  else if(project==='Atmosferi'){
    const c=view.current;
    text=['working','finishing'].includes(view.phase)?(c?'Sbírá · '+c.name+', '+countryLabel(c.country):'Sbírá'):
      view.phase==='offline'?'Sběrač neodpovídá · panel ho spustí znovu':view.phase==='error'?'Poslední dávka selhala · opakuje se':'Zapnuto · čeká na další dávku';
    text+=view.heartbeat?' · signál '+ago(view.heartbeat):'';
  } else text=view.active?'Sbírá · '+view.active+' '+(view.active===1?'profil':view.active<5?'profily':'profilů'):'Zapnuto · žádný aktivní profil';
  const status=$('status');status.replaceChildren(node('i',null,'dot '+(!info.on?'off':/^Sbírá/.test(text)?'on':/neodpovídá|selhala/.test(text)?'warn':'idle')),node('span',text));
  $('kpis').replaceChildren(...view.kpis.map(([label,value,type])=>{
    const e=node('div',null,'kpi');e.append(node('b',type==='pct'?(value==null?'—':pct(value)):fmt(value)),node('span',label));return e;}),node('span','24 h','kpi-note'));
  const rc=info.recheck;
  $('recheck').hidden=!rc?.total;
  if(rc?.total){
    $('recheckBar').style.setProperty('width',(rc.done/rc.total*100).toFixed(1)+'%');
    const left=rc.total-rc.done;
    $('recheckText').textContent=fmt(rc.done)+' / '+fmt(rc.total)+' · '+fmt(rc.emails)+' e-mailů'+(left&&!info.on?' · pozastaveno':left?'':' · hotovo');
  }
}

/* ---------- countries ---------- */
function stateTag(state,extra){const s=node('span',null,'state '+state);s.append(node('i'),node('span',(states[state]||state)+(extra?' · '+extra:'')));return s;}
function countryShell(c,summaryParts,body){
  // Countries start folded: the overview shows each country's overall progress first.
  const d=node('details',null,'country');d.open=opened.has(project+c.code);
  d.ontoggle=()=>{d.open?opened.add(project+c.code):opened.delete(project+c.code);store.set('openedCountries',JSON.stringify([...opened]));};
  const s=node('summary');
  const download=node('a',null,'download');download.href='/export/'+project.toLowerCase()+'/'+c.code+'.csv';download.setAttribute('download','');
  download.title='Stáhnout CSV se všemi kontakty země '+c.name;download.setAttribute('aria-label',download.title);download.append(node('span','CSV'));
  download.onclick=e=>e.stopPropagation();
  s.append(node('span',c.code,'code'),node('b',c.name,'cname'),...summaryParts,/^[A-Z]{2}$/.test(c.code)?download:node('span'),node('i',null,'chevron'));
  d.append(s,body);return d;
}
function leadsButton(count,onclick,label,suffix){
  const b=node('button',null,'leads-link'+(count?'':' none'));b.type='button';b.append(node('span',fmt(count)));
  if(suffix)b.append(node('span',suffix,'muted suffix'));b.append(node('i','→'));
  b.setAttribute('aria-label',(label||'Kontakty')+': '+fmt(count));b.onclick=e=>{e.stopPropagation();onclick();};return b;
}
function tableShell(columns){
  const table=node('table',null,'terms'),head=node('tr');
  for(const [t,cls] of columns)head.append(node('th',t,cls));
  table.append(node('thead'),node('tbody'));table.tHead.append(head);return table;
}
function clickable(tr,go,title){tr.tabIndex=0;tr.title=title;tr.onclick=go;tr.onkeydown=e=>{if(e.key==='Enter')go();};}
function termsTable(c){
  const table=tableShell([['Vyhledávací termín'],['Pokrytí obcí'],['Prověřené weby','num'],['Kontakty','num']]);
  for(const t of c.terms){
    const tr=node('tr'),go=()=>openLeads({country:c.code,name:c.name,mode:'term',value:t.term});
    clickable(tr,go,'Kontakty nalezené hledáním „'+t.term+'“');
    const name=node('td');name.append(node('span',t.term,'term'));if(t.running)name.append(node('span','právě běží','pill run'));
    const cov=node('td');cov.append(node('span',fmt(t.done)+' / '+fmt(t.total),'muted small'),line(t.done,t.total));
    const leads=node('td',null,'num');leads.append(leadsButton(t.leads,go));
    tr.append(name,cov,node('td',fmt(t.checked),'num'),leads);table.tBodies[0].append(tr);
  }
  return table;
}
const groupNames={search:'Vyhledávače',catalog:'Firemní katalogy',other:'Ostatní'};
function sourcesTable(c){
  const table=tableShell([['Zdroj'],['Využití'],['Prověřené weby','num'],['Kontakty','num']]);
  for(const group of ['search','catalog','other']){
    // Old untagged search runs with nothing to show would only add noise.
    const list=c.sources.filter(x=>x.group===group&&(x.leads||x.queries24||x.sites||group!=='search'));if(!list.length)continue;
    const head=node('tr',null,'group'),cell=node('td');cell.colSpan=4;
    const line1=node('div',null,'group-line');line1.append(node('b',groupNames[group]));
    if(group==='catalog'&&c.catalog)line1.append(node('span','prověřeno '+fmt(c.catalog.done)+' / '+fmt(c.catalog.total)+' obcí · '+fmt(c.catalog.checked)+' webů','muted small'));
    cell.append(line1);head.append(cell);table.tBodies[0].append(head);
    for(const x of list){
      const tr=node('tr'),go=()=>openLeads({country:c.code,name:c.name,mode:'source',value:x.name});
      clickable(tr,go,'Kontakty ze zdroje '+x.name);
      const name=node('td');name.append(node('span',x.name,'term'));
      if(group==='search'&&x.queries24>=10&&!x.leads)name.append(node('span','zatím bez kontaktů','pill warn'));
      const use=node('td',null,'muted small');
      use.textContent=group==='search'?(x.queries24?fmt(x.queries24)+' dotazů za 24 h':'24 h bez dotazů')+' · celkem '+fmt(x.queries):
        group==='catalog'?(x.cards!=null?fmt(x.cards)+' mapových karet · ':'')+fmt(x.sites)+' uložených webů':'';
      if (x.scans) {
        const s=x.scans;
        use.append(node('div',fmt(s.stable)+' dočtených seznamů · PSČ '+fmt(s.stableAreas)+' / '+fmt(s.areas)+
          ' · '+fmt(s.retry)+' k opakování'));
        use.append(node('div',fmt(s.beyondFirst||0)+' nálezů po prvním pohledu napříč dotazy'));
      }
      const audit=node('td',null,'num');
      audit.append(node('span',x.checked!=null?fmt(x.checked):x.quality?fmt(x.quality.checks)+' / 24 h':'—'));
      if (x.quality) {
        const q=x.quality,detail=node('details'),summary=node('summary','Výsledky za 24 h');
        detail.onclick=e=>e.stopPropagation();detail.onkeydown=e=>e.stopPropagation();detail.append(summary);
        for(const [label,count] of [['Prověřeno',q.checks],['E-mail na webu',q.raw],['E-mail splnil podmínky',q.qualified],
          ['E-mail mimo obor',q.category],['E-mail mimo lokalitu',q.location],['Pouze telefon',q.phone],
          ['Bez kontaktu',q.empty],['Nepřečteno',q.inaccessible]]) detail.append(node('div',label+' · '+fmt(count)));
        audit.append(detail);
      }
      const leads=node('td',null,'num');leads.append(leadsButton(x.leads,go));
      const confirmed=node('small',fmt(x.added24||0)+' připsáno zdroji / 24 h','muted');
      confirmed.title='Nové kontakty potvrzené adminem v dávkách s jediným zdrojem a zemí. Průměr za hodinu: '+((x.added24||0)/24).toLocaleString('cs-CZ',{maximumFractionDigits:1});
      leads.append(confirmed);
      if(x.added)leads.append(node('small',fmt(x.added)+' potvrzených','muted'));
      tr.append(name,use,audit,leads);table.tBodies[0].append(tr);
    }
  }
  return table;
}
function renderAtmosferi(view){
  return view.countries.map(c=>{
    const progress=node('span',null,'progress');progress.append(node('span',fmt(c.citiesDone)+' / '+fmt(c.cities)+' obcí prohledáno','muted'),line(c.citiesDone,c.cities));
    const all=leadsButton(c.leads,()=>openLeads({country:c.code,name:c.name,mode:'term',value:''}),'Všechny kontakty země','kontaktů');all.classList.add('summary-link');
    const body=node('div',null,'country-body');
    const bar=node('div',null,'country-tools'),seg=node('div',null,'segmented');seg.setAttribute('role','tablist');
    const panel=node('div');
    const show=tab=>{tabs.set(c.code,tab);for(const b of seg.children)b.setAttribute('aria-selected',String(b.dataset.tab===tab));
      panel.replaceChildren(tab==='sources'?sourcesTable(c):c.terms.length?termsTable(c):node('p','Pro tuto zemi zatím nejsou naplánované termíny.','muted empty'));};
    for(const [tab,label] of [['terms','Vyhledávací termíny'],['sources','Zdroje dat']]){
      const b=node('button',label);b.type='button';b.dataset.tab=tab;b.setAttribute('role','tab');b.onclick=()=>show(tab);seg.append(b);
    }
    const a=node('a','Upravit termíny a města','ghost-link');a.href='/atmosferi?country='+encodeURIComponent(c.code)+'#plan';
    bar.append(seg,a);body.append(bar,panel);show(tabs.get(c.code)||'terms');
    if(c.checked24)body.append(node('p','Posledních 24 h: '+fmt(c.checked24)+' prověřených webů · '+fmt(c.contacts24)+' nalezených kontaktů','muted small day'));
    return countryShell(c,[stateTag(c.state,c.current?c.current.name:''),progress,all],body);
  });
}
async function toggleProfile(p,btn){
  btn.disabled=true;
  try{const res=await fetch('/api/profiles',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:p.id,action:p.enabled?'pause':'start'})});
    if(!res.ok)throw Error((await res.json()).error);await refresh(true);}catch(e){showError(e);}finally{btn.disabled=false;}
}
function profileTable(p,countryName){
  const table=tableShell([['Vyhledávací termín'],['Podkategorie v Zrobee'],['Stránky','num'],['Kontakty','num']]);
  const group=node('tr',null,'group'),cell=node('td'),g=node('div',null,'group-line');cell.colSpan=4;cell.append(g);
  g.append(node('b',p.city||p.name),node('span',p.name!==p.city?' · '+p.name:'','muted'),stateTag(p.state));
  const open=p.terms.filter(t=>!t.done).length;if(p.terms.length>8)g.append(node('span',fmt(p.terms.length-open)+' / '+fmt(p.terms.length)+' termínů prohledáno','muted small'));
  if(!p.native&&open){const b=node('button',p.enabled?'Pozastavit':'Spustit','text-btn');b.type='button';b.onclick=()=>toggleProfile(p,b);g.append(b);}
  g.append(leadsButton(p.terms.reduce((n,t)=>n+t.leads,0),()=>openLeads({profile:p,name:countryName,value:''}),'Kontakty profilu'));
  group.append(cell);table.tBodies[0].append(group);
  // Long gap profiles show their terms with results first, then a short tail.
  const rows=[...p.terms].sort((a,b)=>b.leads-a.leads||a.done-b.done);
  for(const t of rows.slice(0,p.terms.length>12?8:rows.length)){
    const tr=node('tr'),go=()=>openLeads({profile:p,name:countryName,value:t.service});clickable(tr,go,'Kontakty pro „'+t.term+'“');
    const name=node('td');name.append(node('span',t.term,'term'));if(t.done)name.append(node('span','prohledáno','pill'));
    const cat=node('td');cat.append(node('span',t.category),node('span',t.group?' · '+t.group:'','muted'));
    const leads=node('td',null,'num');leads.append(leadsButton(t.leads,go));
    tr.append(name,cat,node('td',fmt(t.pages),'num'),leads);table.tBodies[0].append(tr);
  }
  if(rows.length>12){const tr=node('tr'),td=node('td','… a dalších '+fmt(rows.length-8)+' termínů (všechny v kontaktech profilu)','muted small');td.colSpan=4;tr.append(td);table.tBodies[0].append(tr);}
  return table;
}
function coverageLegend(){
  const l=node('div',null,'legend');
  l.append(node('span','V adminu Zrobee','key admin'),node('span','Staženo, zatím mimo admin','key all'));
  return l;
}
function coverageTable(c){
  const cov=c.coverage,wrap=node('div'),table=tableShell([['Kategorie Zrobee'],['Pokryté podkategorie'],['Firmy','num'],['S e-mailem','num']]);
  for(const g of cov.groups){
    const tr=node('tr'),go=()=>openPlaces(c,g);clickable(tr,go,'Firmy v kategorii '+g.name);
    const name=node('td');name.append(node('span',g.name,'term'));
    const progress=node('td'),label=node('span',null,'muted small');
    label.append(node('b',fmt(g.adminCovered),'in-admin'),document.createTextNode(' · '+fmt(g.covered)+' / '+fmt(g.total)));
    progress.append(label,dual(g.adminCovered,g.covered,g.total));
    const firms=node('td',null,'num');firms.append(split(g.firms,g.admin.firms));
    const leads=node('td',null,'num'),col=node('span',null,'split');col.append(leadsButton(g.contacts,go),node('small',fmt(g.admin.emails)+' v adminu','muted'));leads.append(col);
    tr.append(name,progress,firms,leads);table.tBodies[0].append(tr);
  }
  const connect=connectBar(c);if(connect)wrap.append(connect);
  wrap.append(coverageLegend(),table);
  return wrap;
}
async function fillGaps(c,btn){
  btn.disabled=true;
  try{const res=await fetch('/api/zrobee/gaps',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({country:c.code})});
    const r=await res.json();if(!res.ok)throw Error(r.error);
    btn.textContent=r.services?'Hledání spuštěno: '+fmt(r.services)+' podkategorií × '+fmt(r.profiles)+' měst':'Všechny podkategorie jsou pokryté';await refresh(true);
  }catch(e){showError(e);btn.disabled=false;}
}
function searchPanel(c){
  const wrap=node('div');
  if(c.coverage){
    const gaps=c.coverage.total-c.coverage.covered,bar=node('div',null,'gap-bar');
    bar.append(node('span',gaps?fmt(gaps)+' podkategorií zatím nemá žádnou firmu z katalogu ani z webů.':'Všechny podkategorie mají aspoň jednu firmu.','muted small'));
    // Gaps are only meaningful once the catalogue is in; website checks keep shrinking them afterwards.
    if(gaps&&c.coverage.totals.places){const b=node('button','Doplnit mezery hledáním','primary small-btn');b.type='button';b.onclick=()=>fillGaps(c,b);bar.append(b);}
    else if(gaps)bar.append(node('span','Hledání mezer půjde spustit po načtení katalogu.','muted small'));
    wrap.append(bar);
  }
  for(const p of c.profiles)wrap.append(profileTable(p,c.name));
  if(!c.profiles.length)wrap.append(node('p','Zatím žádné hledání. Katalog pokrývá většinu oborů, hledání doplní jen mezery.','muted empty'));
  return wrap;
}
// One-time connection to the Zrobee admin: the Supabase CLI key if it has one, otherwise a pasted key.
function connectBar(c){
  if(!c.coverage||c.coverage.admin?.connected)return null;
  const bar=node('div',null,'gap-bar connect-bar'),text=node('div',null,'small');
  text.append(node('b','Připojit admin Zrobee'),node('span','Panel pak ukáže, které firmy už v adminu jsou (zeleně), a bude do něj každou noc nahrávat nové.','muted'));
  const actions=node('div',null,'import-actions'),go=node('button','Připojit','primary small-btn');go.type='button';
  const form=node('form',null,'key-form');form.hidden=true;
  const field=node('input');field.type='password';field.placeholder='service_role (secret) klíč ze Supabase';field.autocomplete='off';field.setAttribute('aria-label','Klíč adminu Zrobee');
  const save=node('button','Uložit','primary small-btn');form.append(field,save);
  const send=async key=>{
    const res=await fetch('/api/zrobee/admin-connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(key?{key}:{})});
    const r=await res.json();if(res.ok){await refresh(true);return;}
    if(r.needKey){go.hidden=true;form.hidden=false;field.focus();}
    throw Error(r.error);
  };
  go.onclick=async()=>{go.disabled=true;go.textContent='Připojuji…';try{await send();}catch(e){showError(e);}finally{go.disabled=false;go.textContent='Připojit';}};
  form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{await send(field.value);field.value='';}catch(err){showError(err);}finally{save.disabled=false;}};
  actions.append(go,form);bar.append(text,actions);
  return bar;
}
// Nightly import into the Zrobee admin: what it does, what waits, how the last run went, and a manual run.
function importBar(c){
  const im=c.coverage?.import;if(!im)return null;
  const bar=node('div',null,'gap-bar import-bar'),text=node('div',null,'small'),s=im.settings,last=im.last;
  text.append(node('b','Import do adminu Zrobee'));
  const parts=[];
  if(!im.connected)parts.push('chybí připojení k adminu');
  else if(im.busy)parts.push('právě nahrává…');
  else parts.push(s.on?'každou noc po '+s.hour+':00, nejvýš '+fmt(s.cap)+' firem':'vypnuto');
  parts.push(fmt(im.pending)+' firem s e-mailem čeká');
  if(im.inserted||im.merged)parts.push('celkem '+fmt(im.inserted)+' nových, '+fmt(im.merged)+' doplněných');
  text.append(node('span',parts.join(' · '),'muted'));
  if(last){
    const r=node('div',null,'muted');
    if(last.error)r.append(node('span','Poslední běh '+ago(last.started)+' skončil chybou: '+last.error,'warn-text'));
    else{
      r.textContent='Poslední běh '+ago(last.finished||last.started)+(last.trigger==='manual'?' (ručně)':'')+': '+fmt(last.inserted)+' nových, '+fmt(last.merged)+' doplněno, '+fmt(last.skipped)+' přeskočeno'+(last.failed?', '+fmt(last.failed)+' chyb':'');
      const why=Object.entries(last.reasons||{}).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>reasonLabel(k)+' '+fmt(v));
      if(why.length)r.title='Důvody: '+why.join(', ');
    }
    text.append(r);
  }
  const actions=node('div',null,'import-actions');
  const run=node('button',im.busy?'Nahrává se…':'Nahrát teď','primary small-btn');run.type='button';run.disabled=im.busy||!im.connected||!im.pending;
  run.onclick=()=>importAction(c,'run',run);
  const toggle=node('button',s.on?'Vypnout noční import':'Zapnout noční import','text-btn');toggle.type='button';toggle.onclick=()=>importAction(c,s.on?'off':'on',toggle);
  actions.append(toggle,run);bar.append(text,actions);
  return bar;
}
const reasonLabel=k=>({'Invalid email':'neplatný e-mail','No assignable profession':'bez oboru','Email belongs to a contact in another market':'e-mail patří kontaktu v jiné zemi','Existing contact in another market':'kontakt v jiné zemi'})[k]||k;
async function importAction(c,action,btn){
  btn.disabled=true;
  try{const res=await fetch('/api/zrobee/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({country:c.code,action})});
    const r=await res.json();if(!res.ok)throw Error(r.error);
    if(action==='run')btn.textContent='Nahrává se…';await refresh(true);
  }catch(e){showError(e);btn.disabled=false;}
}
function zrobeeSources(c){
  const table=tableShell([['Zdroj'],['Stav'],['Firmy / weby','num'],['Kontakty','num']]);
  const row=(name,state,count,contacts)=>{const tr=node('tr');tr.append(node('td',name,'term'),node('td',state,'muted small'),node('td',count,'num'),node('td',contacts,'num'));table.tBodies[0].append(tr);};
  const cov=c.coverage,st=c.catalogStatus;
  if(cov){
    const a=cov.admin||{},sync=a.sync;
    row('Admin Zrobee',!a.connected?'Chybí připojení (soubor .env v projektu Zrobee)':sync?.status==='error'?'Chyba: '+sync.detail:
      !sync||sync.status==='running'?'Načítá se, co admin už má…':'Synchronizováno '+ago(sync.at),
      fmt(a.firms||0)+' firem',fmt(a.emails||0)+' e-mailů · '+fmt(a.marketing||0)+' s akvizicí');
    const load=cov.load;
    row('Overture Places',st?.status==='loading'?'Načítá se vydání '+st.release+'…':st?.status==='error'?'Chyba načtení: '+st.detail:load?'Vydání '+load.release+' · načteno '+ago(load.loaded_at):'Čeká na první načtení',
      fmt(cov.totals.places||0)+' firem',fmt((cov.totals.emails||0)-(cov.totals.webEmails||0))+' e-mailů');
    row('Weby firem',fmt(cov.totals.checked||0)+' z '+fmt(cov.totals.websites||0)+' prověřeno',fmt(cov.totals.websites||0)+' webů',fmt(cov.totals.webEmails||0)+' e-mailů');
  }
  const terms=c.profiles.flatMap(p=>p.terms);
  row('Vyhledávání',fmt(c.profiles.length)+' profilů · '+fmt(terms.filter(t=>t.done).length)+' / '+fmt(terms.length)+' termínů',fmt(terms.reduce((n,t)=>n+t.pages,0))+' stránek',fmt(c.leads)+' kontaktů');
  const bar=connectBar(c)||importBar(c);if(!bar)return table;
  const wrap=node('div');wrap.append(bar,table);return wrap;
}
function renderZrobee(view){
  const blocks=view.countries.map(c=>{
    const cov=c.coverage;
    const progress=node('span',null,'progress');
    if(cov&&(cov.totals.places||cov.admin?.firms)){const t=node('span',null,'muted');
      t.append(node('b',fmt(cov.adminCovered)+' v adminu','in-admin'),document.createTextNode(' · '+fmt(cov.covered)+' / '+fmt(cov.total)+' podkategorií i se staženými'));
      progress.append(t,dual(cov.adminCovered,cov.covered,cov.total));}
    else if(c.catalogStatus?.status==='loading')progress.append(node('span','Načítá se katalog firem…','muted'));
    else if(c.termsTotal)progress.append(node('span',fmt(c.termsDone)+' / '+fmt(c.termsTotal)+' termínů prohledáno','muted'),line(c.termsDone,c.termsTotal));
    else progress.append(node('span',cov?'Katalog se načte při nejbližší obnově':'Zatím žádný profil sběru','muted'));
    const contacts=(cov?(cov.admin?.emails||0)+(cov.totals.newEmails||0):0)+c.leads;
    const all=leadsButton(contacts,()=>cov?openPlaces(c,null):null,'Kontakty země','kontaktů');all.classList.add('summary-link');
    const body=node('div',null,'country-body');
    const bar=node('div',null,'country-tools'),seg=node('div',null,'segmented'),panel=node('div');
    const tabsFor=cov?[['coverage','Podkategorie'],['search','Hledání'],['sources','Zdroje dat']]:[['search','Hledání'],['sources','Zdroje dat']];
    const show=tab=>{tabs.set('z'+c.code,tab);for(const b of seg.children)b.setAttribute('aria-selected',String(b.dataset.tab===tab));
      panel.replaceChildren(tab==='coverage'?coverageTable(c):tab==='sources'?zrobeeSources(c):searchPanel(c));};
    for(const [tab,label] of tabsFor){const b=node('button',label);b.type='button';b.dataset.tab=tab;b.setAttribute('role','tab');b.onclick=()=>show(tab);seg.append(b);}
    const a=node('a','+ Vlastní profil hledání','ghost-link');a.href='/zrobee#new-profile';
    bar.append(seg,a);body.append(bar,panel);show(tabs.get('z'+c.code)||tabsFor[0][0]);
    return countryShell(c,[stateTag(c.state),progress,all],body);
  });
  if(view.natives.length){
    const body=node('div',null,'country-body');
    for(const p of view.natives){
      const row=node('div',null,'native');row.append(node('b',p.name),stateTag(p.state));
      const a=node('a','Spustit v detailu','ghost-link');a.href='/zrobee#profily';row.append(a);body.append(row);
    }
    blocks.push(countryShell({code:'★',name:'Původní zdroje'},[node('span','katalogy a registry Zrobee','muted')],body));
  }
  return blocks;
}
function render(){
  if(!data||data.project!==project)return;
  renderHead();
  $('newRun').href=project==='Atmosferi'?'/atmosferi#plan':'/zrobee#new-profile';
  const picker=$('filterCountry'),previous=store.get('countryFilter'+project);
  picker.replaceChildren(new Option('Všechny země',''),...data.view.countries.map(c=>new Option(countryLabel(c.code),c.code)));
  picker.value=data.view.countries.some(c=>c.code===previous)?previous:'';
  const view={...data.view,countries:data.view.countries.filter(c=>!picker.value||c.code===picker.value)};
  const blocks=project==='Atmosferi'?renderAtmosferi(view):renderZrobee(view);
  $('countryList').replaceChildren(...(picker.value?blocks.slice(0,view.countries.length):blocks));
  if(!data.view.countries.length)$('countryList').append(node('p','Projekt zatím nesbírá v žádné zemi. Přidej první zemi tlačítkem vpravo nahoře.','muted empty'));
  // Search engines and catalogues live in each country's "Zdroje dat" tab, not in the footer.
  const foot=node('span');const links=node('span',null,'foot-links');
  const add=(label,href)=>{const a=node('a',label);a.href=href;links.append(a);};
  if(project==='Atmosferi'){add('Historie a metriky','/atmosferi#prehled');add('Plán sběru','/atmosferi#plan');}else{add('Profily a exporty','/zrobee#profily');}
  $('foot').replaceChildren(foot,links);
}
$('filterCountry').onchange=()=>{store.set('countryFilter'+project,$('filterCountry').value);render();};

/* ---------- data ---------- */
function showError(e){$('error').textContent=e.message;$('error').hidden=false;}
async function refresh(force){
  if(busy){pendingRefresh=true;return;}busy=true;
  try{
    const res=await fetch('/api/platform?project='+project);if(!res.ok)throw Error('Přehled se nepodařilo načíst.');
    data=await res.json();$('updated').textContent=new Date(data.at).toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'});
    $('pulse').className='pulse ok';$('error').hidden=true;render();
  }catch(e){$('pulse').className='pulse bad';showError(e);}
  finally{busy=false;if(pendingRefresh){pendingRefresh=false;void refresh(force);}}
}
function selectProject(next){
  if(next===project)return;project=next;store.set('project',project);
  $('newRun').href=project==='Atmosferi'?'/atmosferi#plan':'/zrobee#new-profile';
  const url=new URL(location.href);url.searchParams.set('project',project);history.replaceState(null,'',url);
  document.body.classList.add('switching');void refresh().then(()=>document.body.classList.remove('switching'));
  for(const b of $('projects').querySelectorAll('button'))b.setAttribute('aria-selected',String(b.dataset.project===project));
}
$('projects').addEventListener('click',e=>{const b=e.target.closest('button[data-project]');if(b)selectProject(b.dataset.project);});
$('projects').addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){selectProject(project==='Atmosferi'?'Zrobee':'Atmosferi');$('projects').querySelector('[aria-selected="true"]').focus();}});
$('power').onchange=async()=>{
  if(saving)return;saving=true;$('power').disabled=true;
  try{await patchProject({on:$('power').checked});}catch(e){showError(e);}finally{saving=false;$('power').disabled=false;}
};
async function patchProject(body){
  const res=await fetch('/api/projects/'+project.toLowerCase(),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const payload=await res.json().catch(()=>({}));
  if(!res.ok){await refresh(true);throw Error(payload.error||'Změnu se nepodařilo uložit.');}
  await refresh(true);
}

/* ---------- country dialog ---------- */
function countryCount(){const n=$('countryGrid').querySelectorAll('input:checked').length;$('countryCount').textContent=n+' vybráno';$('saveCountries').disabled=!n;}
$('editCountries').onclick=()=>{
  if(!data)return;const info=data.projects[project];
  $('countryTitle').textContent='Země projektu '+project;
  $('countryHint').textContent=project==='Atmosferi'?'Projekt sbírá ve všech zaškrtnutých zemích. Nová země začne s výchozími městy a termíny, upravíš je pod zemí.':
    'Profily Zrobee běží jen v zaškrtnutých zemích. Ostatní se pozastaví, dokud zemi znovu nezaškrtneš.';
  $('countryGrid').replaceChildren(...info.available.map(({code})=>{
    const l=node('label',null,'country-option'),input=node('input');input.type='checkbox';input.value=code;input.checked=info.countries.includes(code);
    input.onchange=countryCount;l.append(input,node('span',code,'code'),node('span',countryLabel(code)));return l;}));
  $('countryError').hidden=true;countryCount();$('countryDialog').showModal();
};
$('allCountries').onclick=()=>{$('countryGrid').querySelectorAll('input').forEach(i=>i.checked=true);countryCount();};
$('noCountries').onclick=()=>{$('countryGrid').querySelectorAll('input').forEach(i=>i.checked=false);countryCount();};
$('countryForm').addEventListener('submit',async e=>{
  if(e.submitter?.value!=='save')return;e.preventDefault();
  const countries=[...$('countryGrid').querySelectorAll('input:checked')].map(i=>i.value);$('saveCountries').disabled=true;
  try{await patchProject({countries});$('countryDialog').close();}
  catch(err){$('countryError').textContent=err.message;$('countryError').hidden=false;}finally{$('saveCountries').disabled=false;}
});

/* ---------- leads dialog ---------- */
let scope=null,leadTimer,leadRequest=0;
const statusText={added:['Přidáno do adminu','ok'],duplicate:['Už v adminu','muted'],partial:['Částečně přidáno','muted'],waiting:['Čeká na import','wait'],exported:['V exportu Zrobee','ok'],sent:['Odesláno do adminu','ok'],
  checked:['Web prověřen','ok'],queued:['Čeká na web','wait'],catalog:['Z katalogu','muted'],inAdmin:['V adminu Zrobee','ok']};
function openLeads(s){
  scope={...s};
  const nav=$('termNav');nav.replaceChildren();
  const item=(label,count,value)=>{const b=node('button',null,'term-item');b.type='button';b.append(node('span',label),node('small',fmt(count)));
    b.setAttribute('aria-pressed',String((scope.value??'')===value));
    b.onclick=()=>{scope.value=value;for(const x of nav.children)x.setAttribute('aria-pressed',String(x===b));loadLeads();};nav.append(b);};
  if(s.profile){
    $('leadsTitle').textContent='Kontakty profilu';$('leadsSub').textContent=project+' · '+s.name+' · '+(s.profile.city||s.profile.name);
    item('Všechny termíny',s.profile.terms.reduce((n,t)=>n+t.leads,0),'');for(const t of s.profile.terms)item(t.term,t.leads,t.service);
  } else {
    const country=data.view.countries.find(c=>c.code===s.country);
    $('leadsTitle').textContent=s.mode==='source'?'Kontakty podle zdroje':'Kontakty podle termínů';$('leadsSub').textContent=project+' · '+s.name;
    if(s.mode==='source'){
      item('Všechny zdroje',country.leads,'');
      for(const group of ['search','catalog','other']){
        const list=country.sources.filter(x=>x.group===group);if(!list.length)continue;
        nav.append(node('span',groupNames[group],'nav-group'));for(const x of list)item(x.name,x.leads,x.name);
      }
    } else {
      item('Všechny kontakty',country.leads,'');
      nav.append(node('span','Vyhledávací termíny','nav-group'));
      for(const t of [...country.terms].sort((a,b)=>b.leads-a.leads))item(t.term,t.leads,t.term);
    }
  }
  $('leadSearch').value='';$('leadsDialog').showModal();loadLeads();
}
function openPlaces(c,group){
  scope={places:true,country:c.code,group:group?.name||'',value:''};
  const nav=$('termNav');nav.replaceChildren();
  $('leadsTitle').textContent=group?group.name:'Firmy podle podkategorií';$('leadsSub').textContent=project+' · '+c.name;
  const item=(label,count,value,groupName)=>{const b=node('button',null,'term-item');b.type='button';b.append(node('span',label),node('small',fmt(count)));
    b.setAttribute('aria-pressed',String(scope.value===value&&scope.group===(groupName??scope.group)));
    b.onclick=()=>{scope.value=value;if(groupName!==undefined)scope.group=groupName;for(const x of nav.querySelectorAll('.term-item'))x.setAttribute('aria-pressed',String(x===b));loadLeads();};nav.append(b);};
  if(group){
    item('Celá kategorie',group.places,'');
    nav.append(node('span','Podkategorie','nav-group'));
    for(const sub of [...group.subcategories].sort((a,b)=>(b.places+b.fromWeb+b.fromSearch)-(a.places+a.fromWeb+a.fromSearch))){
      item(sub.name,sub.places+sub.fromWeb,sub.id);
      if(!sub.covered)nav.lastChild.classList.add('gap');
    }
  } else {
    nav.append(node('span','Kategorie','nav-group'));
    for(const g of c.coverage.groups)item(g.name,g.places,'',g.name);
    scope.group=c.coverage.groups[0]?.name||'';nav.querySelector('.term-item')?.setAttribute('aria-pressed','true');
  }
  $('leadSearch').value='';$('leadsDialog').showModal();loadLeads();
}
async function loadLeads(){
  const id=++leadRequest,q=$('leadSearch').value.trim();
  const url=new URL('/api/leads',location.href);
  if(scope.places){url.pathname='/api/zrobee/places';url.searchParams.set('country',scope.country);if(scope.value)url.searchParams.set('service',scope.value);else if(scope.group)url.searchParams.set('group',scope.group);}
  else if(scope.profile){url.searchParams.set('project','zrobee');url.searchParams.set('profile',scope.profile.id);if(scope.value)url.searchParams.set('service',scope.value);}
  else{url.searchParams.set('project','atmosferi');url.searchParams.set('country',scope.country);if(scope.value)url.searchParams.set(scope.mode==='source'?'source':'term',scope.value);}
  if(q)url.searchParams.set('q',q);
  $('leadRows').replaceChildren(rowMessage('Načítám kontakty…'));
  try{
    const res=await fetch(url);const leads=await res.json();if(!res.ok)throw Error(leads.error);
    if(id!==leadRequest)return;
    $('leadRows').replaceChildren(...leads.map(leadRow));
    if(!leads.length)$('leadRows').append(rowMessage(q?'Nic neodpovídá hledání.':'Přes tento termín zatím nebyl nalezen žádný kontakt s e-mailem.'));
  }catch(e){if(id===leadRequest)$('leadRows').replaceChildren(rowMessage(e.message||'Kontakty se nepodařilo načíst.'));}
}
function rowMessage(text){const tr=node('tr'),td=node('td',text,'muted empty');td.colSpan=5;tr.append(td);return tr;}
function leadRow(l){
  const tr=node('tr');
  const firm=node('td');firm.append(node('b',l.company||host(l.website)));
  if(l.website){const a=node('a',host(l.website),'small');a.href=l.website;a.target='_blank';a.rel='noopener noreferrer';firm.append(a);}
  // Say where a contact came from, unless the current filter already says it.
  const catalog=['Overture Places','OpenStreetMap','Bing Maps'].includes(l.source);
  const via=[];
  if(l.source&&!(scope.mode==='source'&&scope.value))via.push(l.source);
  if(!catalog&&l.term&&l.term!=='Starší kontakty bez termínu'&&!(scope.mode==='term'&&scope.value))via.push(l.term.includes('"')?l.term:'„'+l.term+'“');
  if(via.length&&!scope.profile)firm.append(node('span','přes '+via.join(' · '),'muted small'));
  const mail=node('td');
  if(l.email){const a=node('a',l.email);a.href='mailto:'+l.email;mail.append(a);}
  if(l.phone)mail.append(node('span',l.phone,'muted small'));
  const city=node('td');city.append(node('span',l.city||'—'));if(l.foundFor)city.append(node('span','hledáno pro '+l.foundFor,'muted small'));
  const cat=node('td');
  const kind=l.kindName||(l.kind==='marketing'?'Marketingová agentura':l.kind==='architect'?'Architektonické studio':l.kind==='developer'?'Realitní developer':'');
  if(kind)cat.append(node('span',kind,'small'));
  for(const s of (l.specialty||'').split(/,\s*/).filter(Boolean))cat.append(node('span',s,'chip'));
  if(l.review)cat.append(node('span','k ověření','chip warn'));
  for(const x of (l.extra||[]).slice(0,6))cat.append(node('span',x,'chip web'));
  const [label,tone]=statusText[l.status]||[l.status,'muted'];
  const st=node('td');st.append(node('span',label,'status-tag '+tone));if(l.at)st.append(node('span',ago(l.at),'muted small'));
  tr.append(firm,mail,city,cat,st);return tr;
}
$('leadSearch').oninput=()=>{clearTimeout(leadTimer);leadTimer=setTimeout(loadLeads,250);};
$('leadsClose').onclick=()=>$('leadsDialog').close();
$('leadsDialog').addEventListener('click',e=>{if(e.target===$('leadsDialog'))$('leadsDialog').close();});

if(['#plan','#historie','#prehled'].includes(location.hash))location.replace('/atmosferi'+location.search+location.hash);
else{
  for(const b of $('projects').querySelectorAll('button'))b.setAttribute('aria-selected',String(b.dataset.project===project));
  void refresh();setInterval(()=>{if(!document.hidden&&!$('leadsDialog').open)void refresh();},20000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
}
