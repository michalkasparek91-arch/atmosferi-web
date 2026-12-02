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
let project=/^[A-Za-z0-9-]{2,40}$/.test(params.get('project')||'')?params.get('project'):store.get('project')||'Atmosferi';
let data,saving=false;
const opened=new Set(JSON.parse(store.get('openedCountries')||'null')||[]);
const tabs=new Map();
const states={run:'Sbírá',queue:'Ve frontě',done:'Hotovo',off:'Vypnuto',warn:'Vyžaduje pozornost',empty:'Bez plánu'};
const termLabel=t=>t==='Overture Places'?'Firemní katalogy':t;

/* ---------- header ---------- */
function renderHead(){
  const info=data.projects[project],view=data.view;
  // Tabs: Atmosferi, Zrobee and the projects from the wizard, then "+" for a new one.
  const nav=$('projects'),focused=nav.contains(document.activeElement);
  nav.replaceChildren(...Object.entries(data.projects).map(([key,p])=>{
    const b=node('button',p.name||key);b.type='button';b.dataset.project=key;b.setAttribute('role','tab');
    const sel=key===project;b.setAttribute('aria-selected',String(sel));b.tabIndex=sel?0:-1;
    b.append(node('i',null,'dot '+(!p.on?'off':['working','finishing'].includes(p.phase)?'on':['offline','error'].includes(p.phase)?'warn':'idle')));return b;}));
  const plus=node('button','+','add-project');plus.type='button';plus.title='Nový projekt';plus.setAttribute('aria-label','Nový projekt');plus.onclick=()=>openWizard();
  nav.append(plus);if(focused)nav.querySelector('[aria-selected="true"]')?.focus();
  $('power').checked=info.on;
  let text;
  if(!info.on)text='Vypnuto';
  else if(!info.countries.length)text='Zapnuto · nevybrána žádná země';
  else if(project==='Atmosferi'){
    const c=view.current;
    text=['working','finishing'].includes(view.phase)?(c?'Sbírá · '+c.name+', '+countryLabel(c.country):'Sbírá'):
      view.phase==='offline'?'Sběrač neodpovídá · panel ho spustí znovu':view.phase==='error'?'Poslední dávka selhala · opakuje se':'Zapnuto · čeká na další dávku';
    text+=view.heartbeat?' · signál '+ago(view.heartbeat):'';
  } else if(view.custom) text=view.phase==='working'?'Sbírá':'Zapnuto · hotovo, hlídá nové';
  else text=view.active?'Sbírá · '+view.active+' '+(view.active===1?'profil':view.active<5?'profily':'profilů'):'Zapnuto · žádný aktivní profil';
  const status=$('status');status.replaceChildren(node('i',null,'dot '+(!info.on?'off':/^Sbírá/.test(text)?'on':/neodpovídá|selhala/.test(text)?'warn':'idle')),node('span',text));
  const metrics=[...view.kpis];
  if(project==='Zrobee'){
    const samples=view.countries.map(c=>c.coverage?.webDay).filter(s=>s && Date.now()-s.at<15*60000);
    if(samples.length){
      const complete=samples.length===view.countries.length;
      metrics.push([complete?'Prověřené záznamy katalogu · 24 h':'Prověřené záznamy katalogu · část zemí',samples.reduce((n,s)=>n+s.records,0)]);
    }
  }
  $('kpis').replaceChildren(...metrics.map(([label,value,type])=>{
    const e=node('div',null,'kpi');e.append(node('b',type==='pct'?(value==null?'—':pct(value)):fmt(value)),node('span',label));return e;}),...(view.pulse?[pulseChart(view.pulse)]:[]),node('span',view.kpiNote||'24 h','kpi-note'));
  const rc=info.recheck;
  $('recheck').hidden=!rc?.total;
  if(rc?.total){
    $('recheckBar').style.setProperty('width',(rc.done/rc.total*100).toFixed(1)+'%');
    const left=rc.total-rc.done;
    $('recheckText').textContent=fmt(rc.done)+' / '+fmt(rc.total)+' · '+fmt(rc.emails)+' e-mailů'+(left&&!info.on?' · pozastaveno':left?'':' · hotovo');
  }
}

// How the collection runs: the last 24 hours hour by hour. One axis, one unit (websites):
// a light bar = websites checked that hour, the dark part of it = those with a contact found.
function pulseChart(hours){
  const W=168,H=30,bw=5,gap=2,ns='http://www.w3.org/2000/svg';
  const max=Math.max(1,...hours.map(h=>Math.max(h.checks,h.contacts)));
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox',`0 0 ${W} ${H}`);svg.setAttribute('width',W);svg.setAttribute('height',H);svg.setAttribute('role','img');
  const total=hours.reduce((n,h)=>n+h.checks,0),found=hours.reduce((n,h)=>n+h.contacts,0);
  svg.setAttribute('aria-label',`Posledních 24 hodin: ${total} prověřených webů, ${found} kontaktů`);
  const base=document.createElementNS(ns,'line');
  Object.entries({x1:0,x2:W,y1:H-.5,y2:H-.5,class:'pulse-base'}).forEach(([k,v])=>base.setAttribute(k,v));svg.append(base);
  const now=new Date();
  hours.forEach((h,i)=>{
    const x=i*(bw+gap),g=document.createElementNS(ns,'g');g.setAttribute('class','pulse-hour');
    const from=new Date(now-(23-i)*3600000-3600000),to=new Date(now-(23-i)*3600000);
    const t=document.createElementNS(ns,'title');
    t.textContent=`${from.toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'})}–${to.toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'})} · ${fmt(h.checks)} webů · ${fmt(h.contacts)} kontaktů`;
    const hit=document.createElementNS(ns,'rect');
    Object.entries({x:x-1,y:0,width:bw+gap,height:H,class:'pulse-hit'}).forEach(([k,v])=>hit.setAttribute(k,v));
    g.append(t,hit);
    for(const [value,cls] of [[h.checks,'pulse-checks'],[h.contacts,'pulse-contacts']]){
      if(!value)continue;
      const height=Math.max(2,value/max*(H-2)),r=document.createElementNS(ns,'rect');
      Object.entries({x,y:H-1-height,width:bw,height,rx:1.5,class:cls}).forEach(([k,v])=>r.setAttribute(k,v));g.append(r);
    }
    svg.append(g);
  });
  const box=node('div',null,'run-curve'),legend=node('span',null,'pulse-legend');
  legend.append(node('i',null,'checks'),node('span','weby'),node('i',null,'contacts'),node('span','kontakty'));
  box.title='Posledních 24 hodin po hodinách';
  box.append(svg,legend);
  return box;
}

/* ---------- countries ---------- */
function stateTag(state,extra){const s=node('span',null,'state '+state);s.append(node('i'),node('span',(states[state]||state)+(extra?' · '+extra:'')));return s;}
function countryShell(c,summaryParts,body){
  // Countries start folded: the overview shows each country's overall progress first.
  const key=project+c.code,d=node('details',null,'country');d.open=opened.has(key);
  const mount=()=>{if(typeof body==='function'){body=body();d.append(body);}};
  d.ontoggle=()=>{if(!d.isConnected)return;if(d.open)mount();d.open?opened.add(key):opened.delete(key);store.set('openedCountries',JSON.stringify([...opened]));};
  const s=node('summary');
  const download=node('a',null,'download');download.href='/export/'+project.toLowerCase()+'/'+c.code+'.csv';download.setAttribute('download','');
  download.title='Stáhnout CSV se všemi kontakty země '+c.name;download.setAttribute('aria-label',download.title);download.append(node('span','CSV'));
  download.onclick=e=>e.stopPropagation();
  s.append(node('span',c.code,'code'),node('b',c.name,'cname'),...summaryParts,/^[A-Z]{2}$/.test(c.code)?download:node('span'),node('i',null,'chevron'));
  d.append(s);if(typeof body!=='function')d.append(body);else if(d.open)mount();return d;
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
      if (x.name==='Bing Maps' && x.cards) {
        if (x.fields) {
          const f=x.fields;
          use.append(node('div','Na kartách · telefon '+fmt(f.phones)+' · e-mail '+fmt(f.emails)+' · popis '+fmt(f.descriptions)+' · kategorie '+fmt(f.categories)));
        }
        const csv=node('a','Karty z mapy · CSV');csv.href='/export/atmosferi/maps/'+c.code+'.csv';csv.download='';
        csv.onclick=e=>e.stopPropagation();csv.onkeydown=e=>e.stopPropagation();use.append(node('br'),csv);
      }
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
  wrap.append(coverageLegend(),table);
  return wrap;
}
async function fillGaps(c,btn){
  btn.disabled=true;
  try{const res=await fetch('/api/zrobee/gaps',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({country:c.code})});
    const r=await res.json();if(!res.ok)throw Error(r.error);
    btn.textContent=r.services?'Hledání spuštěno: '+fmt(r.services)+' podkategorií v '+fmt(r.profiles)+' městech':'Všechny podkategorie jsou pokryté';await refresh(true);
  }catch(e){showError(e);btn.disabled=false;}
}
function searchPanel(c){
  const wrap=node('div');
  if(c.coverage){
    const gaps=c.coverage.total-c.coverage.covered,bar=node('div',null,'gap-bar');
    bar.append(node('span',gaps?fmt(gaps)+' podkategorií zatím nemá žádnou firmu z katalogu ani z webů.':'Všechny podkategorie mají aspoň jednu firmu.','muted small'));
    // Gaps are only meaningful once the catalogue is in; website checks keep shrinking them afterwards.
    // Also when every subcategory has some firm: the search goes where the territory map is still grey.
    if(c.coverage.totals.places){const b=node('button','Doplnit mezery hledáním','primary small-btn');b.type='button';b.title='Hledá podkategorie pokrývající méně než 60 % území ve městech, kde zatím chybí (Bing Maps).';b.onclick=()=>fillGaps(c,b);bar.append(b);}
    else if(gaps&&!c.noCatalog)bar.append(node('span','Hledání mezer půjde spustit po načtení katalogu.','muted small'));
    wrap.append(bar);
  }
  for(const p of c.profiles)wrap.append(profileTable(p,c.name));
  if(!c.profiles.length)wrap.append(node('p','Zatím žádné hledání. Katalog pokrývá většinu oborů, hledání doplní jen mezery.','muted empty'));
  return wrap;
}
// One connection to the Zrobee admin for the whole project: a button next to the project settings
// opens a dialog for the secret key (or lets the panel try the Supabase CLI).
function adminChip(){
  const chip=$('adminChip'),admin=project==='Zrobee'&&!data.view.custom?data.view.admin:null;
  chip.hidden=!admin;if(!admin){clearTimeout(adminPoll);return;}
  drawAdminChip(admin.connected,admin.progress);
}
// While the panel pairs its copy with the admin, the button fills up like a progress bar
// (contacts read / contacts the admin has) and asks only for this small number every few seconds.
let adminPoll=0;
function drawAdminChip(connected,p){
  const chip=$('adminChip');
  const rows=p?.countries||[],errors=rows.filter(x=>x.status==='error'),syncing=connected&&p?.syncing;
  const share=syncing?(p.share==null?null:Math.max(0.02,Math.min(1,p.share))):1;
  chip.className='admin-chip '+(!connected?'off':errors.length?'warn':syncing?'sync':'on')+(syncing&&share==null?' unknown':'');
  chip.style.setProperty('--fill',((share??0)*100).toFixed(1)+'%');
  chip.textContent=!connected?'Připojit admin':errors.length?'Admin · chyba synchronizace':syncing?'Páruji admin'+(share==null?'…':' · '+Math.floor(share*100)+' %'):'Admin připojen';
  const last=rows.filter(x=>x.status==='ready').sort((a,b)=>b.at-a.at)[0];
  chip.title=!connected?'Připojit admin Zrobee pro celý projekt'
    :errors.length?errors.map(x=>x.country+': '+x.detail).join('\n')
    :syncing?rows.map(x=>x.country+': '+fmt(x.read)+(Number.isFinite(x.total)?' / '+fmt(x.total):'')+(x.running||!x.full_at?' · načítá se':' · hotovo')).join('\n')
    :last?'Synchronizováno '+ago(last.at):'Načítá se, co admin už má…';
  clearTimeout(adminPoll);
  if(syncing&&!errors.length)adminPoll=setTimeout(pollAdmin,5000);
}
async function pollAdmin(){
  if(document.hidden||project!=='Zrobee'){adminPoll=setTimeout(pollAdmin,5000);return;}
  try{
    const r=await fetch('/api/zrobee/admin-progress',{signal:AbortSignal.timeout(8000)});
    const a=await r.json();if(!r.ok)throw Error();
    const was=data?.view?.admin?.progress?.syncing;
    if(data?.view?.admin)Object.assign(data.view.admin,{connected:a.connected,progress:a.progress});
    drawAdminChip(a.connected,a.progress);
    if(was&&!a.progress?.syncing)void refresh(true); // paired: coverage now counts the whole admin
  }catch{adminPoll=setTimeout(pollAdmin,10000);}
}
function openAdminDialog(){
  const admin=data?.view?.admin||{};
  $('adminState').textContent=admin.connected?'Admin je připojený. Nový klíč stávající nahradí.':'Admin zatím není připojený.';
  $('adminError').hidden=true;$('adminKey').value='';$('adminDialog').showModal();$('adminKey').focus();
}
async function connectAdmin(key,btn,label){
  $('adminError').hidden=true;btn.disabled=true;const text=btn.textContent;btn.textContent=label;
  try{
    // The collector may be busy writing the catalogue; do not wait for ever.
    const res=await fetch('/api/zrobee/admin-connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(key?{key}:{}),signal:AbortSignal.timeout(90000)});
    const r=await res.json().catch(()=>({}));if(!res.ok)throw Error(r.error||'Připojení se nepodařilo.');
    $('adminDialog').close();await refresh(true);
  }catch(e){
    $('adminError').textContent=e.name==='TimeoutError'?'Sběrač teď neodpovídá (zapisuje katalog). Zkus to prosím za minutu znovu.':e.message;$('adminError').hidden=false;
  }finally{btn.disabled=false;btn.textContent=text;}
}
$('adminChip').onclick=openAdminDialog;
$('adminAuto').onclick=()=>connectAdmin('',$('adminAuto'),'Zkouším Supabase CLI…');
$('adminForm').onsubmit=e=>{
  if(e.submitter?.value==='cancel')return;
  e.preventDefault();const key=$('adminKey').value.trim();if(!key){$('adminKey').focus();return;}
  void connectAdmin(key,$('adminSave'),'Ověřuji…');
};
// Nightly import into the Zrobee admin: what it does, what waits, how the last run went, and a manual run.
// What the next import would send, row by row: name, e-mail and where it came from, place, subcategories.
async function importPreview(c){
  const dlg=$('previewDialog'),body=$('previewRows');
  body.replaceChildren(node('tr',null));body.firstChild.append(node('td','Načítám…','muted'));
  $('previewTitle').textContent='Náhled importu · '+countryLabel(c.code);dlg.showModal();
  try{
    const res=await fetch('/api/zrobee/import-preview?country='+c.code);const rows=await res.json();if(!res.ok)throw Error(rows.error);
    body.replaceChildren(...rows.map(r=>{const tr=node('tr');
      const firm=node('td');firm.append(node('b',r.name));if(r.website){firm.append(node('br'),node('span',r.website.replace(/^https?:\/\//,''),'muted small'));}
      const mail=node('td');mail.append(node('span',r.email||''),node('br'),node('span',r.email_source==='katalog'?'z katalogu':r.email_source?'z webu':'','muted small'));
      const place=node('td');place.append(node('span',[r.street,[r.postcode,r.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')),node('br'),
        node('span',r.lat!=null?r.lat.toFixed(4)+', '+r.lon.toFixed(4):'bez souřadnic',r.lat!=null?'muted small':'warn-text small'));
      tr.append(firm,mail,place,node('td',(r.obory||[]).join(', '),'small'),node('td',r.lead_id?'doplní existující':'nová firma','muted small'));return tr;}));
    if(!rows.length)body.replaceChildren(node('tr'));
  }catch(e){body.replaceChildren(node('tr'));body.firstChild.append(node('td',e.message,'warn-text'));}
}
function importBar(c,im=c.coverage?.import,endpoint='/api/zrobee/import',title='Import do adminu Zrobee'){
  if(!im)return null;
  const bar=node('div',null,'gap-bar import-bar'),text=node('div',null,'small'),s=im.settings,last=im.last;
  text.append(node('b',title));
  const parts=[];
  if(!im.connected)parts.push('chybí připojení k adminu');
  else if(im.busy)parts.push('právě nahrává…');
  else parts.push(s.on?'každou noc po '+s.hour+':00, nejvýš '+fmt(s.cap)+' firem':'vypnuto');
  parts.push(fmt(im.pending)+' firem s e-mailem čeká');
  if(im.sharedPhones)parts.push(fmt(im.sharedPhones)+' sdílených čísel k ověření');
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
  run.onclick=()=>importAction(c,'run',run,endpoint);
  if(endpoint==='/api/zrobee/import'&&im.pending){const look=node('button','Náhled','text-btn');look.type='button';look.onclick=()=>importPreview(c);actions.append(look);}
  const toggle=node('button',s.on?'Vypnout noční import':'Zapnout noční import','text-btn');toggle.type='button';toggle.onclick=()=>importAction(c,s.on?'off':'on',toggle,endpoint);
  actions.append(toggle,run);bar.append(text,actions);
  return bar;
}
const reasonLabel=k=>({'Invalid email':'neplatný e-mail','No assignable profession':'bez oboru','Email belongs to a contact in another market':'e-mail patří kontaktu v jiné zemi','Existing contact in another market':'kontakt v jiné zemi'})[k]||k;
async function importAction(c,action,btn,endpoint='/api/zrobee/import'){
  btn.disabled=true;
  try{const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({country:c.code,action})});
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
    row('Admin Zrobee',!a.connected?'Nepřipojeno · tlačítko „Připojit admin“ nahoře':sync?.status==='error'?'Chyba: '+sync.detail:
      !sync||sync.status==='running'?'Načítá se, co admin už má…':'Synchronizováno '+ago(sync.at),
      fmt(a.firms||0)+' firem',fmt(a.emails||0)+' e-mailů · '+fmt(a.marketing||0)+' s akvizicí');
    const load=cov.load;
    // Home markets (CZ, SK, HU) have no Overture catalogue here, only the admin layer.
    if(!c.noCatalog){
    row('Overture Places',st?.status==='loading'?'Načítá se vydání '+st.release+'…':st?.status==='error'?'Chyba načtení: '+st.detail:load?'Vydání '+load.release+' · načteno '+ago(load.loaded_at):'Čeká na první načtení',
      fmt(cov.totals.places||0)+' firem',fmt((cov.totals.emails||0)-(cov.totals.webEmails||0))+' e-mailů');
    row('Weby firem',fmt(cov.totals.checked||0)+' z '+fmt(cov.totals.websites||0)+' prověřeno',fmt(cov.totals.websites||0)+' webů',fmt(cov.totals.webEmails||0)+' e-mailů');
    }
  }
  const terms=c.profiles.flatMap(p=>p.terms);
  row('Vyhledávání',fmt(c.profiles.length)+' profilů · '+fmt(terms.filter(t=>t.done).length)+' / '+fmt(terms.length)+' termínů',fmt(terms.reduce((n,t)=>n+t.pages,0))+' stránek',fmt(c.leads)+' kontaktů');
  const bar=importBar(c);if(!bar)return table;
  const wrap=node('div');wrap.append(bar,table);return wrap;
}
/* ---------- health of the panel itself ---------- */
// A small chip appears next to the clock only when something needs attention; the footer link opens the details.
let health=null;
const mb=b=>b==null?'–':fmt(Math.round(b/1048576))+' MB';
async function loadHealth(){
  try{const res=await fetch('/api/health/detail');if(!res.ok)return;health=await res.json();}catch{return;}
  const f=health.freezes,t=health.threads,recent=health.problems.filter(p=>Date.now()-p.at<10*60000).length;
  const issues=[];
  if(f.longestMs>10000)issues.push('panel se zadrhl na '+Math.round(f.longestMs/1000)+' s');
  if(!t.work)issues.push('sběr stojí');
  if(health.catalogWal>1073741824)issues.push('log katalogu '+mb(health.catalogWal));
  if(recent>=5)issues.push(recent+' chyb za 10 min');
  const chip=$('healthChip');chip.hidden=!issues.length;chip.textContent=issues[0]||'';chip.title=issues.join(' · ');
}
function openHealth(){
  if(!health){void loadHealth().then(()=>health&&openHealth());return;}
  const f=health.freezes,t=health.threads,q=health.queues,list=$('healthList');
  $('healthLead').textContent='Běží '+fmt(Math.round(health.uptime/60))+' min · stav k '+new Date(health.at).toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'});
  const rows=[
    ['Zadrhnutí za hodinu',f.lastHour?fmt(f.lastHour)+'× · nejdelší '+fmt(Math.round(f.longestMs/1000))+' s':'žádné'],
    ['Vlákna','sběr '+(t.work?'běží':'stojí')+' · katalog '+(t.catalog?'běží':'spí')+' · přehledy '+(t.read?'běží':'spí')],
    ['Log katalogu',mb(health.catalogWal)],
    ['Fronta webů katalogu',q.websites==null?'–':fmt(q.websites)],
    ['Nové prověření webů',q.recheck==null?'–':fmt(q.recheck)],
    ['Dávky čekající na import',q.importFiles==null?'–':fmt(q.importFiles)],
  ];
  list.replaceChildren(...rows.flatMap(([k,v])=>[node('dt',k),node('dd',v)]));
  const problems=$('healthProblems');
  problems.replaceChildren(...(health.problems.length?health.problems.map(p=>{const li=node('li');li.append(node('span',new Date(p.at).toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'}),'muted'),document.createTextNode(' '+p.text));return li;}):[node('li','Žádné.','muted')]));
  $('healthDialog').showModal();
}
$('healthChip').onclick=openHealth;
void loadHealth();setInterval(()=>{if(!document.hidden)void loadHealth();},60000);

/* ---------- territory: where in the country the contacts are ---------- */
// The country in squares of ~30 km. Grey = businesses exist there, none in the chosen category yet;
// orange = downloaded, not yet in the admin; green = in the admin. Darker = more firms.
// One country response includes every filter. Switching a trade uses the same grid and DOM.
const territoryPanels=new Map();
const pctText=v=>(v>=10||v===0?Math.round(v):v.toFixed(1)).toString().replace('.',',')+' %';
function territoryPanel(country){
  const existing=territoryPanels.get(country);
  if(existing){existing.refresh();return existing.wrap;}
  const wrap=node('div',null,'territory'),head=node('div',null,'territory-head'),pick=node('select');
  pick.setAttribute('aria-label','Obor na mapě');pick.disabled=true;
  const stats=node('span',null,'muted small'),body=node('div',null,'territory-body');
  head.append(pick,stats);wrap.append(head,body);
  body.append(node('p','Načítám mapu pokrytí…','muted empty'));
  let geo,tag,loaded=0,pending=false,top=1;
  const cells=new Map(),buttons=new Map();
  function draw(){
    const key=pick.value;
    const scope=key.startsWith('s:')?geo.services[key.slice(2)]:key.startsWith('g:')?geo.groups[key.slice(2)]:geo.all;
    const hits=new Map((scope?.cells||[]).map(([id,firms,admin])=>[id,[firms,admin]]));
    for(const [id,cell] of cells){
      const [firms,admin]=hits.get(id)||[0,0];
      if(cell.firms===firms && cell.admin===admin)continue;
      cell.firms=firms;cell.admin=admin;
      cell.rect.setAttribute('class',admin?'admin':firms?'fresh':'empty');
      cell.rect.style.opacity=admin||firms? .6+.4*Math.min(1,Math.log1p(firms+admin)/Math.log1p(top/4)):
        .25+.5*Math.min(1,Math.log1p(cell.weight)/Math.log1p(top));
      cell.tip.textContent=admin||firms?fmt(admin)+' v adminu · '+fmt(firms)+' staženo':'V tomto oboru zatím žádná firma · '+fmt(cell.weight)+' firem celkem';
    }
    for(const [name,button] of buttons)button.setAttribute('aria-pressed',String(key==='g:'+name));
    stats.textContent='Pokryté území '+pctText(scope?.coverage||0)+' · v adminu '+pctText(scope?.admin||0)+' · čtverec ≈ '+geo.grid.km+' km';
    stats.title='Podíl území vážený počtem firem. Mapa vypočtena '+new Date(geo.at).toLocaleString('cs-CZ');
  }
  function display(next){
    if(geo?.at===next.at)return;
    const selected=pick.value;geo=next;
    const groups=new Map();
    for(const s of geo.categories){if(!groups.has(s.category))groups.set(s.category,[]);groups.get(s.category).push(s);}
    pick.replaceChildren(new Option('Všechny obory',''));
    for(const [name,items] of groups){
      const group=document.createElement('optgroup');group.label=name;group.append(new Option(name+' · celá kategorie','g:'+name));
      for(const s of items)group.append(new Option(s.name,'s:'+s.id));pick.append(group);
    }
    pick.value=selected;if(pick.selectedIndex<0)pick.selectedIndex=0;
    cells.clear();buttons.clear();
    pick.disabled=!geo.activity.length;
    if(!geo.activity.length){stats.textContent='';body.replaceChildren(node('p','Zatím žádné firmy se souřadnicemi.','muted empty'));return;}
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),{cols,rows}=geo.grid;
    svg.setAttribute('viewBox','0 0 '+cols+' '+rows);svg.setAttribute('class','geo-map');svg.setAttribute('role','img');
    svg.setAttribute('aria-label','Mapa pokrytí · '+countryLabel(country));
    top=Math.max(1,...geo.activity.map(([,n])=>n));
    for(const [id,weight] of geo.activity){
      const rect=document.createElementNS(ns,'rect'),tip=document.createElementNS(ns,'title');
      for(const [attr,v] of [['x',id%cols+.08],['y',rows-1-Math.floor(id/cols)+.08],['width',.84],['height',.84],['rx',.18]])rect.setAttribute(attr,v);
      rect.append(tip);svg.append(rect);cells.set(id,{rect,tip,weight});
    }
    const mapBox=node('div',null,'geo-map-box'),legend=node('div',null,'legend geo-legend'),list=node('div',null,'geo-list');
    legend.append(node('span','V adminu','key admin'),node('span','Staženo, zatím mimo admin','key all'),node('span','Firmy jsou, obor zatím ne','key empty'));
    mapBox.append(svg,legend);
    for(const name of [...groups.keys()].sort((a,b)=>(geo.groups[a]?.coverage||0)-(geo.groups[b]?.coverage||0))){
      const v=geo.groups[name]||{coverage:0,admin:0},row=node('button',null,'geo-row');row.type='button';
      row.append(node('span',name),dual(v.admin,v.coverage,100),node('span',pctText(v.coverage),'num'));
      row.title=pctText(v.admin)+' území v adminu · '+pctText(v.coverage)+' i se staženými';
      row.onclick=()=>{pick.value='g:'+name;draw();};buttons.set(name,row);list.append(row);
    }
    body.replaceChildren(mapBox,list);draw();
  }
  async function refresh(){
    if(pending||Date.now()-loaded<60000)return;
    pending=true;
    try{
      const res=await fetch('/api/zrobee/territory?country='+encodeURIComponent(country),{headers:tag?{'If-None-Match':tag}:{},signal:AbortSignal.timeout(180000)});
      if(res.status===304){loaded=Date.now();return;}
      if(!res.ok)throw Error('Mapa se nepodařila načíst.');
      display(await res.json());tag=res.headers.get('ETag');loaded=Date.now();
    }catch{
      if(!geo){
        const retry=node('button','Načíst znovu','ghost');retry.type='button';retry.onclick=refresh;
        body.replaceChildren(node('p','Mapa zatím není k dispozici.','muted'),retry);
      }
    }finally{pending=false;}
  }
  pick.onchange=draw;
  territoryPanels.set(country,{wrap,refresh});void refresh();return wrap;
}
const zrobeeRows=new Map();
function renderZrobee(view){
  const blocks=view.countries.map(c=>{
    const fingerprint=JSON.stringify(c);
    const cached=zrobeeRows.get(c.code);
    if(cached?.fingerprint===fingerprint){
      const map=territoryPanels.get(c.code);
      if(cached.row.open && map?.wrap.isConnected)map.refresh();
      return cached.row;
    }
    const cov=c.coverage;
    const progress=node('span',null,'progress');
    if(cov&&(cov.totals.places||cov.admin?.firms)){const t=node('span',null,'muted');
      t.append(node('b',fmt(cov.adminCovered)+' v adminu','in-admin'),document.createTextNode(' · '+fmt(cov.covered)+' / '+fmt(cov.total)+' podkategorií i se staženými'));
      progress.append(t,dual(cov.adminCovered,cov.covered,cov.total));}
    else if(!cov && c.coverageStatus)progress.append(node('span',c.coverageStatus==='error'?'Statistiky čekají na opakování':'Počítám pokrytí země…','muted'));
    else if(c.catalogStatus?.status==='loading')progress.append(node('span','Načítá se katalog firem…','muted'));
    else if(c.termsTotal)progress.append(node('span',fmt(c.termsDone)+' / '+fmt(c.termsTotal)+' termínů prohledáno','muted'),line(c.termsDone,c.termsTotal));
    else progress.append(node('span',cov?(c.noCatalog?'Načítá se, co admin už má…':'Katalog se načte při nejbližší obnově'):'Zatím žádný profil sběru','muted'));
    const contacts=(cov?(cov.admin?.emails||0)+(cov.totals.newEmails||0):0)+c.leads;
    const all=leadsButton(contacts,()=>cov?openPlaces(c,null):null,'Kontakty země','kontaktů');all.classList.add('summary-link');
    if(!cov && c.coverageStatus){all.replaceChildren(node('span','…'));all.disabled=true;all.setAttribute('aria-label','Čekám na počet kontaktů');}
    const buildBody=()=>{
    const body=node('div',null,'country-body');
    const bar=node('div',null,'country-tools'),seg=node('div',null,'segmented'),panel=node('div');
    const tabsFor=cov?[['coverage','Podkategorie'],['area','Území'],['search','Hledání'],['sources','Zdroje dat']]:[...(c.coverageStatus?[['area','Území']]:[]),['search','Hledání'],['sources','Zdroje dat']];
    const show=tab=>{tabs.set('z'+c.code,tab);for(const b of seg.children)b.setAttribute('aria-selected',String(b.dataset.tab===tab));
      panel.replaceChildren(tab==='coverage'?coverageTable(c):tab==='area'?territoryPanel(c.code):tab==='sources'?zrobeeSources(c):searchPanel(c));};
    for(const [tab,label] of tabsFor){const b=node('button',label);b.type='button';b.dataset.tab=tab;b.setAttribute('role','tab');b.onclick=()=>show(tab);seg.append(b);}
    const a=node('a','+ Vlastní profil hledání','ghost-link');a.href='/zrobee#new-profile';
    bar.append(seg,a);body.append(bar,panel);show(tabsFor.find(([key])=>key===tabs.get('z'+c.code))?.[0]||tabsFor[0][0]);
    return body;
    };
    const row=countryShell(c,[stateTag(c.state),progress,all],buildBody);
    zrobeeRows.set(c.code,{fingerprint,row});
    return row;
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
  $('newRun').href=project==='Atmosferi'?'/atmosferi#plan':'/zrobee#new-profile';$('newRun').hidden=Boolean(data.view.custom);
  adminChip();
  const picker=$('filterCountry'),previous=store.get('countryFilter'+project);
  picker.replaceChildren(new Option('Všechny země',''),...data.view.countries.map(c=>new Option(countryLabel(c.code),c.code)));
  picker.value=data.view.countries.some(c=>c.code===previous)?previous:'';
  const view={...data.view,countries:data.view.countries.filter(c=>!picker.value||c.code===picker.value)};
  const blocks=project==='Atmosferi'?renderAtmosferi(view):data.view.custom?renderCustom(view):renderZrobee(view);
  const list=$('countryList'),rows=picker.value?blocks.slice(0,view.countries.length):blocks;
  for(const child of [...list.children])if(!rows.includes(child))child.remove();
  for(const [index,row] of rows.entries())if(list.children[index]!==row)list.insertBefore(row,list.children[index]||null);
  if(!data.view.countries.length)$('countryList').append(node('p','Projekt zatím nesbírá v žádné zemi. Přidej první zemi tlačítkem vpravo nahoře.','muted empty'));
  // Search engines and catalogues live in each country's "Zdroje dat" tab, not in the footer.
  const foot=node('span');const links=node('span',null,'foot-links');
  const add=(label,href)=>{const a=node('a',label);a.href=href;links.append(a);};
  if(project==='Atmosferi'){add('Historie a metriky','/atmosferi#prehled');add('Plán sběru','/atmosferi#plan');}
  else if(data.view.custom){const del=node('button','Smazat projekt','text-btn danger');del.type='button';del.onclick=()=>removeProject(del);links.append(del);}
  else{add('Profily a exporty','/zrobee#profily');}
  {const h=node('button','Zdraví panelu','text-btn foot-health');h.type='button';h.onclick=openHealth;links.append(h);}
  $('foot').replaceChildren(foot,links);
}
$('filterCountry').onchange=()=>{store.set('countryFilter'+project,$('filterCountry').value);render();};

/* ---------- data ---------- */
function showError(e){$('error').textContent=e.message;$('error').hidden=false;}
let request=null,retryTimer;
function loadingView() {
  $('power').disabled=true;$('editCountries').disabled=true;
  $('updated').textContent='Načítám přehled…';
  let cached;
  try {cached=JSON.parse(sessionStorage.getItem('overview-v2:'+project));}catch{}
  if(cached?.project===project && cached.view && cached.projects?.[project]){
    data=cached;
    render();
    $('updated').textContent='Poslední data · '+new Date(cached.at).toLocaleTimeString('cs-CZ');
  }else{
    data=null;
    for(const id of ['status','kpis','foot','countryList'])$(id).replaceChildren();
    $('recheck').hidden=true;
    $('countryList').append(node('p','Načítám země a statistiky projektu…','muted empty'));
  }
}
async function refresh(force=false){
  if(request && !force)return;
  request?.abort();
  const controller=new AbortController(),wanted=project;
  request=controller;clearTimeout(retryTimer);
  const timeout=setTimeout(()=>controller.abort(),15000);
  try{
    const res=await fetch('/api/platform?project='+encodeURIComponent(wanted)+(force?'&fresh=1':''),{signal:controller.signal});
    if(!res.ok)throw Error('Čekám na odpověď sběrače.');
    const payload=await res.json();
    if(controller!==request || wanted!==project)return;
    data=payload;
    if(data.project!==project){project=data.project;store.set('project',project);}
    render();
    const old=Date.now()-data.at>45000;
    $('updated').textContent=(old?'Poslední data · ':'')+new Date(data.at).toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'});
    $('pulse').className=old?'pulse':'pulse ok';$('error').hidden=true;
    $('power').disabled=saving || Boolean(data.preliminary);$('editCountries').disabled=Boolean(data.preliminary);
    if(['Zrobee','Atmosferi'].includes(project))try{sessionStorage.setItem('overview-v2:'+project,JSON.stringify(payload));}catch{}
    if(data.preliminary || old || data.view.countries.some(c=>!c.coverage && c.coverageStatus==='loading'))
      retryTimer=setTimeout(()=>{if(!document.hidden)void refresh();},5000);
  }catch(e){
    if(controller!==request || wanted!==project)return;
    $('pulse').className='pulse bad';
    $('updated').textContent=data?'Poslední data · '+new Date(data.at).toLocaleTimeString('cs-CZ'):'Čekám na sběrač';
    showError(Error('Čekám na data projektu. Další pokus za 5 sekund.'));
    retryTimer=setTimeout(()=>{if(!document.hidden)void refresh();},5000);
  }finally{clearTimeout(timeout);if(request===controller)request=null;}
}
function selectProject(next){
  if(next===project)return;
  project=next;store.set('project',project);
  const url=new URL(location.href);url.searchParams.set('project',project);history.replaceState(null,'',url);
  loadingView();
  for(const b of $('projects').querySelectorAll('button[data-project]'))b.setAttribute('aria-selected',String(b.dataset.project===project));
  request?.abort();request=null;void refresh();
}
$('projects').addEventListener('click',e=>{const b=e.target.closest('button[data-project]');if(b)selectProject(b.dataset.project);});
$('projects').addEventListener('keydown',e=>{
  if(!['ArrowLeft','ArrowRight'].includes(e.key)||!data)return;
  const keys=Object.keys(data.projects),i=keys.indexOf(project),next=keys[(i+(e.key==='ArrowRight'?1:-1)+keys.length)%keys.length];
  selectProject(next);});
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
  if(scope.projectPlaces){url.pathname='/api/projects/'+scope.slug+'/places';url.searchParams.set('country',scope.country);if(scope.value)url.searchParams.set('service',scope.value);}
  else if(scope.places){url.pathname='/api/zrobee/places';url.searchParams.set('country',scope.country);if(scope.value)url.searchParams.set('service',scope.value);else if(scope.group)url.searchParams.set('group',scope.group);}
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
  if(l.sharedPhone)cat.append(node('span','sdílený telefon','chip warn'));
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
  queueMicrotask(()=>{loadingView();void refresh();});setInterval(()=>{const a=document.activeElement;if(!document.hidden&&!$('leadsDialog').open&&!(a?.matches?.('#countryList input, #countryList select')))void refresh();},20000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
}

/* ---------- projects from the wizard ---------- */
function renderCustom(view){
  const admin=view.destination?.kind==='admin';
  return view.countries.map(c=>{
    const cov=c.coverage,t=cov.totals,progress=node('span',null,'progress');
    if(c.catalogStatus?.status==='loading'&&!t.places)progress.append(node('span','Načítá se katalog firem…','muted'));
    else if(c.catalogStatus?.status==='error'&&!t.places)progress.append(node('span','Katalog se nepodařilo načíst, zkusí se znovu','muted warn-text'));
    else if(t.places){const label=node('span',null,'muted');
      label.append(node('b',fmt(t.emails+t.searchEmails)+' s e-mailem','in-admin'),document.createTextNode(' · '+fmt(t.places)+' firem · weby '+(t.websites?Math.round(t.checked/t.websites*100):0)+' % prověřeno'));
      progress.append(label,admin?dual(t.inAdmin,t.emails,t.places):line(t.checked,t.websites));}
    else progress.append(node('span',c.profiles.length?'Hledá se ve vyhledávačích':'Katalog se načte do pár minut','muted'));
    const all=leadsButton(c.leads,()=>openProjectPlaces(view,c,null),'Kontakty země','kontaktů');all.classList.add('summary-link');
    const body=node('div',null,'country-body'),bar=node('div',null,'country-tools'),seg=node('div',null,'segmented'),panel=node('div');
    const tabsFor=[['obory','Obory'],...(view.search?.on?[['search','Hledání']]:[]),['sources','Zdroje dat']];
    const show=tab=>{tabs.set(view.slug+c.code,tab);for(const b of seg.children)b.setAttribute('aria-selected',String(b.dataset.tab===tab));
      panel.replaceChildren(tab==='obory'?oboryTable(view,c):tab==='search'?projectSearch(c):projectSources(view,c));};
    for(const [tab,label] of tabsFor){const b=node('button',label);b.type='button';b.dataset.tab=tab;b.setAttribute('role','tab');b.onclick=()=>show(tab);seg.append(b);}
    bar.append(seg);body.append(bar,panel);show(tabsFor.some(x=>x[0]===tabs.get(view.slug+c.code))?tabs.get(view.slug+c.code):'obory');
    return countryShell(c,[stateTag(c.state),progress,all],body);
  });
}
function oboryTable(view,c){
  const admin=view.destination?.kind==='admin';
  const table=tableShell([['Obor'],['Prověřené weby'],['Firmy','num'],...(admin?[['V adminu','num']]:[]),['S e-mailem','num']]);
  for(const o of c.coverage.obory){
    const tr=node('tr'),go=()=>openProjectPlaces(view,c,o);clickable(tr,go,'Firmy v oboru '+o.name);
    const name=node('td');name.append(node('span',o.name,'term'));if(o.search)name.append(node('span','+ '+fmt(o.search)+' z hledání','pill'));
    const web=node('td');web.append(node('span',fmt(o.checked)+' / '+fmt(o.websites),'muted small'),line(o.checked,o.websites));
    const leads=node('td',null,'num');leads.append(leadsButton(o.emails+o.searchEmails,go));
    tr.append(name,web,node('td',fmt(o.places),'num'),...(admin?[node('td',fmt(o.inAdmin),'num')]:[]),leads);table.tBodies[0].append(tr);
  }
  return table;
}
function projectSearch(c){
  if(!c.profiles.length)return node('p','Hledání začne, jakmile se načte katalog: vezme města, kde je nejvíc firem z tvých oborů.','muted empty');
  const table=tableShell([['Město'],['Hledaný výraz'],['Obor'],['Stránky','num'],['Kontakty','num']]);
  for(const p of c.profiles)for(const t of p.terms){
    const tr=node('tr'),go=()=>openLeads({profile:p,name:c.name,value:t.service});clickable(tr,go,'Kontakty pro „'+t.term+'“ · '+p.city);
    const city=node('td');city.append(node('span',p.city,'term'));if(p.state==='run'&&!t.done)city.append(node('span','právě běží','pill run'));
    const term=node('td');term.append(node('span',t.term));if(t.done)term.append(node('span','prohledáno','pill'));
    const leads=node('td',null,'num');leads.append(leadsButton(t.leads,go));
    tr.append(city,term,node('td',t.category,'muted'),node('td',fmt(t.pages),'num'),leads);table.tBodies[0].append(tr);
  }
  return table;
}
function projectSources(view,c){
  const table=tableShell([['Zdroj'],['Stav'],['Firmy / weby','num'],['Kontakty','num']]);
  const row=(name,state,count,contacts)=>{const tr=node('tr');tr.append(node('td',name,'term'),node('td',state,'muted small'),node('td',count,'num'),node('td',contacts,'num'));table.tBodies[0].append(tr);};
  const t=c.coverage.totals,st=c.catalogStatus,load=c.coverage.load;
  row('Overture Places',st?.status==='loading'?'Načítá se…':st?.status==='error'?'Chyba: '+(st.detail||''):load?'Vydání '+load.release+' · načteno '+ago(load.loaded_at):'Čeká na první načtení',fmt(t.places)+' firem','');
  row('Weby firem',fmt(t.checked)+' z '+fmt(t.websites)+' prověřeno',fmt(t.websites)+' webů',fmt(t.emails)+' e-mailů');
  if(view.search?.on)row('Vyhledávání',fmt(c.profiles.length)+' měst',fmt(t.search)+' firem',fmt(t.searchEmails)+' e-mailů');
  const wrap=node('div'),bar=importBar(c,view.import,'/api/projects/'+view.slug+'/import','Import do adminu · '+(view.import?.table||''));
  if(bar)wrap.append(bar);
  const what=node('p',null,'muted small project-def');
  what.textContent='Obory: '+view.obory.map(o=>o.name+(o.categories.length?' ('+o.categories.length+' kategorií)':'')).join(', ')+(view.search?.on?' · vyhledávače: '+view.obory.flatMap(o=>o.terms).join(', '):'');
  wrap.append(table,what);return wrap;
}
function openProjectPlaces(view,c,obor){
  scope={projectPlaces:true,slug:view.slug,country:c.code,value:obor?.id||''};
  const nav=$('termNav');nav.replaceChildren();
  $('leadsTitle').textContent=obor?obor.name:'Firmy podle oborů';$('leadsSub').textContent=view.name+' · '+c.name;
  const item=(label,count,value)=>{const b=node('button',null,'term-item');b.type='button';b.append(node('span',label),node('small',fmt(count)));
    b.setAttribute('aria-pressed',String(scope.value===value));
    b.onclick=()=>{scope.value=value;for(const x of nav.querySelectorAll('.term-item'))x.setAttribute('aria-pressed',String(x===b));loadLeads();};nav.append(b);};
  item('Všechny obory',c.coverage.totals.places,'');nav.append(node('span','Obory','nav-group'));
  for(const o of c.coverage.obory)item(o.name,o.places,o.id);
  $('leadSearch').value='';$('leadsDialog').showModal();loadLeads();
}
async function removeProject(btn){
  if(btn.dataset.confirm!=='1'){btn.dataset.confirm='1';btn.textContent='Opravdu smazat? Klikni znovu';setTimeout(()=>{btn.dataset.confirm='';btn.textContent='Smazat projekt';},5000);return;}
  btn.disabled=true;
  try{const res=await fetch('/api/projects/'+project,{method:'DELETE',headers:{'Content-Type':'application/json'},body:'{}'});const r=await res.json();if(!res.ok)throw Error(r.error);
    selectProject('Atmosferi');}catch(e){showError(e);btn.disabled=false;}
}

/* ---------- wizard: new project ---------- */
const wizardSteps=['Název','Co hledáme','Země','Vyhledávače','Kam s kontakty','Spustit'];
let wiz;
function openWizard(){
  wiz={step:0,name:'',obory:[{name:'',categories:[],terms:'',words:''}],countries:[],search:{on:false,cities:10},
    destination:{kind:'csv',url:'',key:'',table:'',columns:{},sourceValue:'sber-kontaktu',cap:300,hour:2},tables:null,labels:{}};
  drawWizard();$('projectWizard').showModal();
}
function drawWizard(){
  const d=$('projectWizard'),f=node('form');f.method='dialog';f.noValidate=true;
  const head=node('div',null,'dialog-head'),h=node('div');h.append(node('h2','Nový projekt'),node('p','Krok '+(wiz.step+1)+' z '+wizardSteps.length+' · '+wizardSteps[wiz.step],'muted'));
  const close=node('button','×','close');close.type='button';close.setAttribute('aria-label','Zavřít');close.onclick=()=>d.close();head.append(h,close);
  const steps=node('ol',null,'wizard-steps');wizardSteps.forEach((t,i)=>{const li=node('li',t);if(i<wiz.step)li.className='done';if(i===wiz.step)li.className='now';steps.append(li);});
  const body=node('div',null,'wizard-body'),err=node('p',null,'error');err.hidden=true;
  [stepName,stepObory,stepCountries,stepSearch,stepDestination,stepSummary][wiz.step](body);
  const foot=node('div',null,'dialog-foot');
  const back=node('button','← Zpět','ghost');back.type='button';back.hidden=!wiz.step;back.onclick=()=>{wiz.step--;drawWizard();};
  const next=node('button',wiz.step===wizardSteps.length-1?'Založit a spustit':'Pokračovat →','primary');next.type='submit';
  foot.append(back,next);
  f.onsubmit=async e=>{e.preventDefault();
    const problem=wizardProblem();if(problem){err.textContent=problem;err.hidden=false;return;}
    if(wiz.step<wizardSteps.length-1){wiz.step++;drawWizard();return;}
    next.disabled=true;next.textContent='Zakládám…';
    try{const res=await fetch('/api/custom-projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(wizardPayload())});
      const r=await res.json();if(!res.ok)throw Error(r.error);d.close();selectProject(r.slug);}
    catch(x){err.textContent=x.message;err.hidden=false;next.disabled=false;next.textContent='Založit a spustit';}};
  f.append(head,steps,body,err,foot);d.replaceChildren(f);
  body.querySelector('input,select')?.focus();
}
const field=(label,input,hint)=>{const l=node('label',null,'wfield');l.append(node('span',label));l.append(input);if(hint)l.append(node('small',hint,'muted'));return l;};
const textInput=(value,onInput,placeholder)=>{const i=node('input');i.value=value;i.placeholder=placeholder||'';i.oninput=()=>onInput(i.value);return i;};
const splitList=v=>String(v||'').split(/[,;\n]/).map(x=>x.trim()).filter(Boolean);
function stepName(b){
  b.append(field('Jak se projekt jmenuje',textInput(wiz.name,v=>wiz.name=v,'např. Svatební fotografové'),'Objeví se jako záložka vedle Atmosferi a Zrobee.'));
}
function stepObory(b){
  b.append(node('p','Obor = skupina firem, které chceš oslovit. Vyber k němu kategorie z katalogu firem (hledej česky i anglicky).','muted small'));
  wiz.obory.forEach((o,i)=>{
    const card=node('div',null,'obor-card');
    const top=node('div',null,'obor-top'),nameInput=textInput(o.name,v=>{o.name=v;},'např. Svatební fotograf');
    nameInput.addEventListener('change',()=>{if(!query.value.trim())suggest();});
    top.append(field('Obor '+(i+1),nameInput));
    if(wiz.obory.length>1){const x=node('button','Odebrat','text-btn');x.type='button';x.onclick=()=>{wiz.obory.splice(i,1);drawWizard();};top.append(x);}
    const chips=node('div',null,'chips');
    const drawChips=()=>{chips.replaceChildren(...o.categories.map(id=>{const c=node('button',null,'chip on');c.type='button';c.append(node('span',wiz.labels[id]||id),node('i','×'));
      c.title='Odebrat';c.onclick=()=>{o.categories=o.categories.filter(x=>x!==id);drawChips();};return c;}));};
    drawChips();
    const results=node('div',null,'chips suggest');
    const query=textInput('',()=>suggest(),'hledej kategorii: fotograf, svatba, photographer…');
    let timer;const suggest=()=>{clearTimeout(timer);timer=setTimeout(async()=>{
      const q=query.value.trim()||o.name.trim();if(q.length<2){results.replaceChildren();return;}
      const res=await fetch('/api/project-categories?q='+encodeURIComponent(q));const list=await res.json();
      results.replaceChildren(...list.filter(c=>!o.categories.includes(c.id)).slice(0,14).map(c=>{
        const label=(c.cs?c.cs.split(',')[0]:c.en);wiz.labels[c.id]=label+' · '+c.en;
        const chip=node('button',null,'chip');chip.type='button';chip.title=(c.cs||c.en)+' · ~'+fmt(c.n)+' firem v katalogu (celý svět)';chip.append(node('span',label),node('small',c.en+' · ~'+fmt(c.n)));
        chip.onclick=()=>{o.categories.push(c.id);drawChips();suggest();};return chip;}));
      if(!list.length)results.replaceChildren(node('span','Nic nenalezeno, zkus jiné slovo nebo anglicky.','muted small'));
    },200);};
    card.append(top,field('Kategorie z katalogu',query),results,node('small','Vybrané:','muted'),chips,
      field('Hledané výrazy pro vyhledávače (nepovinné)',textInput(o.terms,v=>o.terms=v,'v jazyce země, oddělené čárkou: Hochzeitsfotograf, Fotostudio')),
      field('Slova na webu firmy (nepovinné)',textInput(o.words,v=>o.words=v,'pomůžou poznat obor z webu: Hochzeitsfotografie, Brautpaar')));
    b.append(card);
    if(o.name&&!o.categories.length)suggest();
  });
  const add=node('button','+ Další obor','text-btn');add.type='button';add.onclick=()=>{wiz.obory.push({name:'',categories:[],terms:'',words:''});drawWizard();};
  b.append(add);
}
function stepCountries(b){
  const grid=node('div',null,'country-grid');
  for(const c of data.projects.Atmosferi.available){
    const l=node('label',null,'country-option'),i=node('input');i.type='checkbox';i.value=c.code;i.checked=wiz.countries.includes(c.code);
    i.onchange=()=>{wiz.countries=i.checked?[...wiz.countries,c.code]:wiz.countries.filter(x=>x!==c.code);};
    l.append(i,node('span',countryLabel(c.code)),node('small',c.code,'muted'));grid.append(l);
  }
  b.append(node('p','Ve kterých zemích sbírat. Katalog i weby se projdou v každé zvlášť.','muted small'),grid);
}
function stepSearch(b){
  const hasTerms=wiz.obory.some(o=>splitList(o.terms).length);
  const on=node('input');on.type='checkbox';on.checked=wiz.search.on;on.disabled=!hasTerms;on.onchange=()=>{wiz.search.on=on.checked;drawWizard();};
  const l=node('label',null,'switch-line');l.append(on,node('span','Hledat i ve vyhledávačích'));
  b.append(l,node('p',hasTerms?'Projde hledané výrazy ve městech, kde je nejvíc firem z katalogu. Pomalejší a s menší výtěžností než katalog, ale najde i firmy, které v katalogu nejsou.':'Pro vyhledávače doplň v kroku „Co hledáme“ hledané výrazy. Bez nich projekt pojede jen z katalogu, což je rychlejší a výtěžnější.','muted small'));
  if(wiz.search.on){
    const sel=node('select');for(const n of [5,10,20,30]){const o=new Option(n+' největších měst',n);o.selected=wiz.search.cities===n;sel.append(o);}
    sel.onchange=()=>wiz.search.cities=Number(sel.value);b.append(field('Kolik měst v každé zemi',sel));
  }
}
function stepDestination(b){
  const d=wiz.destination;
  const choice=(kind,title,text)=>{const l=node('label',null,'choice'+(d.kind===kind?' on':''));const r=node('input');r.type='radio';r.name='dest';r.checked=d.kind===kind;
    r.onchange=()=>{d.kind=kind;drawWizard();};const t=node('div');t.append(node('b',title),node('span',text,'muted small'));l.append(r,t);return l;};
  b.append(choice('csv','Jen CSV ke stažení','Kontakty uvidíš v panelu a stáhneš po zemích.'),
    choice('admin','Do vlastního adminu (Supabase)','Každou noc nahraje nové firmy s e-mailem do tvé tabulky. Duplicitní e-maily přeskočí.'));
  if(d.kind!=='admin')return;
  const url=textInput(d.url,v=>d.url=v.trim(),'https://xxxx.supabase.co'),key=textInput(d.key,v=>d.key=v.trim(),'sb_secret_… nebo service_role');key.type='password';key.autocomplete='off';
  const load=node('button','Načíst tabulky','primary small-btn');load.type='button';
  const box=node('div',null,'admin-box');
  load.onclick=async()=>{load.disabled=true;load.textContent='Načítám…';
    try{const res=await fetch('/api/custom-projects/schema',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:d.url,key:d.key})});
      const r=await res.json();if(!res.ok)throw Error(r.error);wiz.tables=r;if(!r.some(t=>t.name===d.table))d.table='';drawWizard();}
    catch(e){box.replaceChildren(node('p',e.message,'error'));load.disabled=false;load.textContent='Načíst tabulky';}};
  b.append(field('Adresa projektu Supabase',url),field('Secret / service_role klíč',key,'Uloží se jen na tomto PC, šifrovaně pro tvůj účet Windows.'),load,box);
  if(!wiz.tables)return;
  const table=node('select');table.append(new Option('— vyber tabulku —',''));
  for(const t of wiz.tables){const o=new Option(t.name,t.name);o.selected=t.name===d.table;table.append(o);}
  table.onchange=()=>{d.table=table.value;const t=wiz.tables.find(x=>x.name===d.table);d.columns={...(t?.guess||{})};drawWizard();};
  box.append(field('Tabulka pro kontakty',table));
  const t=wiz.tables.find(x=>x.name===d.table);if(!t)return;
  const grid=node('div',null,'map-grid');
  for(const [fieldName,label] of [['company','Firma *'],['email','E-mail *'],['phone','Telefon'],['website','Web'],['city','Město'],['country','Země'],['category','Obor'],['source','Zdroj']]){
    const sel=node('select');sel.append(new Option('— nevyplňovat —',''));
    for(const c of t.columns){const o=new Option(c.name+(c.required?' *':''),c.name);o.selected=d.columns[fieldName]===c.name;sel.append(o);}
    sel.onchange=()=>{d.columns[fieldName]=sel.value;};grid.append(node('span',label),sel);
  }
  box.append(node('b','Co kam zapisovat','small'),grid,field('Hodnota do sloupce Zdroj',textInput(d.sourceValue,v=>d.sourceValue=v)));
  const cap=node('select');for(const n of [100,300,1000,2000]){const o=new Option('nejvýš '+n+' firem za noc',n);o.selected=d.cap===n;cap.append(o);}cap.onchange=()=>d.cap=Number(cap.value);
  box.append(field('Noční import (po 2:00)',cap));
}
function stepSummary(b){
  const p=wizardPayload(),list=node('dl',null,'summary-list');
  const item=(k,v)=>list.append(node('dt',k),node('dd',v));
  item('Projekt',p.name);
  item('Obory',p.obory.map(o=>o.name+' · '+o.categories.length+' kategorií'+(o.terms.length?' · '+o.terms.join(', '):'')).join('\n'));
  item('Země',p.countries.map(countryLabel).join(', '));
  item('Vyhledávače',p.search.on?'ano, '+p.search.cities+' měst v každé zemi':'ne, jen katalog a weby');
  item('Kontakty',p.destination.kind==='admin'?'do tabulky '+p.destination.table+' v '+p.destination.url.replace('https://','')+', nejvýš '+p.destination.cap+' za noc':'CSV ke stažení');
  b.append(list,node('p','Po založení se hned začne stahovat katalog firem (pár minut na zemi) a pak se procházejí jejich weby. Projekt jde kdykoli vypnout přepínačem nahoře.','muted small'));
}
function wizardPayload(){
  const d=wiz.destination;
  return {name:wiz.name.trim(),countries:wiz.countries,search:wiz.search,
    obory:wiz.obory.map(o=>({name:o.name.trim(),categories:o.categories,terms:splitList(o.terms),words:splitList(o.words)})),
    destination:d.kind==='admin'?{kind:'admin',url:d.url,key:d.key,table:d.table,columns:Object.fromEntries(Object.entries(d.columns).filter(([,v])=>v)),sourceValue:d.sourceValue,cap:d.cap,hour:d.hour}:{kind:'csv'}};
}
function wizardProblem(){
  const p=wizardPayload();
  if(wiz.step===0&&p.name.length<2)return 'Napiš název projektu.';
  if(wiz.step===1){
    if(!p.obory.length||p.obory.some(o=>!o.name))return 'Každý obor potřebuje název.';
    if(p.obory.some(o=>!o.categories.length&&!o.terms.length))return 'U každého oboru vyber aspoň jednu kategorii z katalogu (nebo napiš hledaný výraz).';
  }
  if(wiz.step===2&&!p.countries.length)return 'Vyber aspoň jednu zemi.';
  if(wiz.step===3&&p.search.on&&!p.obory.some(o=>o.terms.length))return 'Pro vyhledávače doplň hledané výrazy.';
  if(wiz.step===3&&!p.search.on){const blind=p.obory.find(o=>!o.categories.length);if(blind)return 'Obor „'+blind.name+'“ nemá kategorii z katalogu, bez vyhledávačů by nic nenašel. Zapni vyhledávače, nebo mu v kroku 2 přidej kategorii.';}
  if(wiz.step===4&&p.destination.kind==='admin'){
    if(!wiz.tables)return 'Načti tabulky adminu.';
    if(!p.destination.table)return 'Vyber tabulku.';
    if(!p.destination.columns.company||!p.destination.columns.email)return 'Přiřaď aspoň firmu a e-mail.';
  }
  return null;
}
