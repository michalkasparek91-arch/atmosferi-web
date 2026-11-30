const $=id=>document.getElementById(id);
const fmt=n=>Number(n||0).toLocaleString('cs-CZ');
const pct=(n,d=1)=>(n*100).toLocaleString('cs-CZ',{maximumFractionDigits:d})+' %';
const region=new Intl.DisplayNames('cs',{type:'region'});
const countryLabel=c=>{try{return region.of(c);}catch{return c;}};
const node=(tag,value,cls)=>{const el=document.createElement(tag);if(value!=null)el.textContent=value;if(cls)el.className=cls;return el;};
const ago=at=>{if(!at)return 'zatím nikdy';const s=Math.max(0,Math.round((Date.now()-at)/1000));
  return s<60?'před '+s+' s':s<3600?'před '+Math.round(s/60)+' min':s<172800?'před '+Math.round(s/3600)+' h':new Date(at).toLocaleDateString('cs-CZ');};
const line=(done,total)=>{const w=node('span',null,'line'),f=node('span');f.style.setProperty('width',(total?Math.min(100,done/total*100):0).toFixed(2)+'%');w.append(f);return w;};
const host=url=>{try{return new URL(url).hostname.replace(/^www\./,'');}catch{return url||'';}};
const store={get(k){try{return localStorage.getItem(k);}catch{return null;}},set(k,v){try{localStorage.setItem(k,v);}catch{}}};

const params=new URLSearchParams(location.search);
let project=['Atmosferi','Zrobee'].includes(params.get('project'))?params.get('project'):store.get('project')==='Zrobee'?'Zrobee':'Atmosferi';
let data,busy=false,saving=false,pendingRefresh=false;
const closed=new Set(JSON.parse(store.get('closedCountries')||'null')||[]);
const states={run:'Sbírá',queue:'Ve frontě',done:'Hotovo',off:'Vypnuto',warn:'Vyžaduje pozornost',empty:'Bez plánu'};
const termLabel=t=>t==='Overture Places'?'Katalog Overture Places':t;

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
    const e=node('div',null,'kpi');e.append(node('b',type==='pct'?(value==null?'—':pct(value)):fmt(value)),node('span',label));return e;}),node('span','posledních 24 h','kpi-note'));
  const rc=info.recheck;
  $('recheck').hidden=!rc?.total;
  if(rc?.total){
    $('recheckBar').style.setProperty('width',(rc.done/rc.total*100).toFixed(1)+'%');
    const left=rc.total-rc.done;
    $('recheckText').textContent=fmt(rc.done)+' / '+fmt(rc.total)+' · '+fmt(rc.emails)+' nových e-mailů'+(left&&!info.on?' · pozastaveno':left?'':' · hotovo');
  }
}

/* ---------- countries ---------- */
function stateTag(state,extra){const s=node('span',null,'state '+state);s.append(node('i'),node('span',(states[state]||state)+(extra?' · '+extra:'')));return s;}
function countryShell(c,summaryParts,body){
  const d=node('details',null,'country');d.open=!closed.has(project+c.code)&&!c.collapsed;
  d.ontoggle=()=>{d.open?closed.delete(project+c.code):closed.add(project+c.code);store.set('closedCountries',JSON.stringify([...closed]));};
  const s=node('summary');s.append(node('span',c.code,'code'),node('b',c.name,'cname'),...summaryParts);
  d.append(s,body);return d;
}
function leadsButton(count,onclick,label,suffix){
  const b=node('button',null,'leads-link'+(count?'':' none'));b.type='button';b.append(node('span',fmt(count)));
  if(suffix)b.append(node('span',suffix,'muted suffix'));b.append(node('i','→'));
  b.setAttribute('aria-label',(label||'Kontakty')+': '+fmt(count));b.onclick=e=>{e.stopPropagation();onclick();};return b;
}
function renderAtmosferi(view){
  return view.countries.map(c=>{
    const progress=node('span',null,'progress');progress.append(node('span',fmt(c.citiesDone)+' / '+fmt(c.cities)+' obcí','muted'),line(c.citiesDone,c.cities));
    const all=leadsButton(c.leads,()=>openLeads({country:c.code,name:c.name}),'Všechny kontakty země','kontaktů');all.classList.add('summary-link');
    const table=node('table',null,'terms');
    const head=node('tr');for(const [t,cls] of [['Vyhledávací termín'],['Pokrytí obcí'],['Prověřené weby','num'],['Kontakty','num']])head.append(node('th',t,cls));
    table.append(node('thead'),node('tbody'));table.tHead.append(head);
    for(const t of c.terms){
      const tr=node('tr');tr.tabIndex=0;tr.title='Zobrazit kontakty nalezené přes „'+termLabel(t.term)+'“';
      const go=()=>openLeads({country:c.code,name:c.name,term:t.term});tr.onclick=go;tr.onkeydown=e=>{if(e.key==='Enter')go();};
      const name=node('td');name.append(node('span',termLabel(t.term),'term'));
      if(t.running)name.append(node('span','právě běží','pill run'));
      if(t.orphan&&t.term!=='Starší kontakty bez termínu')name.append(node('span','mimo plán','pill'));
      const cov=node('td');if(t.total){cov.append(node('span',fmt(t.done)+' / '+fmt(t.total),'muted small'),line(t.done,t.total));}else cov.append(node('span','—','muted'));
      const leads=node('td',null,'num');leads.append(leadsButton(t.leads,go));
      tr.append(name,cov,node('td',fmt(t.checked),'num'),leads);table.tBodies[0].append(tr);
    }
    const body=node('div',null,'country-body');
    if(c.terms.length)body.append(table);else body.append(node('p','Pro tuto zemi zatím nejsou naplánované termíny.','muted empty'));
    const actions=node('div',null,'country-actions');
    const a=node('a','Upravit termíny a města','ghost-link');a.href='/atmosferi?country='+encodeURIComponent(c.code)+'#plan';actions.append(a);
    if(c.checked24)actions.prepend(node('span','24 h: '+fmt(c.checked24)+' webů · '+fmt(c.contacts24)+' kontaktů','muted small'));
    body.append(actions);
    return countryShell(c,[stateTag(c.state,c.current?c.current.name:''),progress,all],body);
  });
}
async function toggleProfile(p,btn){
  btn.disabled=true;
  try{const res=await fetch('/api/profiles',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:p.id,action:p.enabled?'pause':'start'})});
    if(!res.ok)throw Error((await res.json()).error);await refresh(true);}catch(e){showError(e);}finally{btn.disabled=false;}
}
function profileTable(p,countryName){
  const table=node('table',null,'terms');
  const head=node('tr');for(const [t,cls] of [['Vyhledávací termín'],['Podkategorie v Zrobee'],['Stránky','num'],['Kontakty','num']])head.append(node('th',t,cls));
  table.append(node('thead'),node('tbody'));table.tHead.append(head);
  const group=node('tr',null,'group'),cell=node('td'),g=node('div',null,'group-line');cell.colSpan=4;cell.append(g);
  g.append(node('b',p.city||p.name),node('span',p.name!==p.city?' · '+p.name:'','muted'),stateTag(p.state));
  if(!p.native&&p.terms.some(t=>!t.done)){const b=node('button',p.enabled?'Pozastavit':'Spustit','text-btn');b.type='button';b.onclick=()=>toggleProfile(p,b);g.append(b);}
  g.append(leadsButton(p.terms.reduce((n,t)=>n+t.leads,0),()=>openLeads({profile:p,name:countryName}),'Kontakty profilu'));
  group.append(cell);table.tBodies[0].append(group);
  for(const t of p.terms){
    const tr=node('tr');tr.tabIndex=0;const go=()=>openLeads({profile:p,name:countryName,service:t.service});tr.onclick=go;tr.onkeydown=e=>{if(e.key==='Enter')go();};
    const name=node('td');name.append(node('span',t.term,'term'));if(t.done)name.append(node('span','prohledáno','pill'));
    const cat=node('td');cat.append(node('span',t.category),node('span',t.group?' · '+t.group:'','muted'));
    const leads=node('td',null,'num');leads.append(leadsButton(t.leads,go));
    tr.append(name,cat,node('td',fmt(t.pages),'num'),leads);table.tBodies[0].append(tr);
  }
  return table;
}
function renderZrobee(view){
  const blocks=view.countries.map(c=>{
    c.collapsed=!c.profiles.length;
    const progress=node('span',null,'progress');
    if(c.termsTotal)progress.append(node('span',fmt(c.termsDone)+' / '+fmt(c.termsTotal)+' termínů prohledáno','muted'),line(c.termsDone,c.termsTotal));
    else progress.append(node('span','Zatím žádný profil sběru','muted'));
    const sum=node('span',null,'sum');if(c.leads){sum.append(node('b',fmt(c.leads)),node('span',' kontaktů','muted'));}
    const body=node('div',null,'country-body');
    for(const p of c.profiles)body.append(profileTable(p,c.name));
    if(!c.profiles.length)body.append(node('p','V této zemi zatím není žádný profil sběru.','muted empty'));
    const actions=node('div',null,'country-actions'),a=node('a','+ Přidat město a podkategorii','ghost-link');a.href='/zrobee#new-profile';actions.append(a);body.append(actions);
    return countryShell(c,[stateTag(c.state),progress,sum],body);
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
  $('countryList').replaceChildren(...(project==='Atmosferi'?renderAtmosferi(data.view):renderZrobee(data.view)));
  if(!data.view.countries.length)$('countryList').append(node('p','Projekt zatím nesbírá v žádné zemi. Přidej první zemi tlačítkem vpravo nahoře.','muted empty'));
  const parts=[];
  if(data.view.sources.length)parts.push('Vyhledávače 24 h: '+data.view.sources.map(([s,n])=>s+' '+fmt(n)).join(' · '));
  if(data.view.maps)parts.push('Bing Maps '+fmt(data.view.maps.cards)+' karet');
  const foot=node('span',parts.join('   ·   '));const links=node('span',null,'foot-links');
  const add=(label,href)=>{const a=node('a',label);a.href=href;links.append(a);};
  if(project==='Atmosferi'){add('Historie a metriky','/atmosferi#prehled');add('Plán sběru','/atmosferi#plan');}else{add('Profily a exporty','/zrobee#profily');}
  $('foot').replaceChildren(foot,links);
}

/* ---------- data ---------- */
function showError(e){$('error').textContent=e.message;$('error').hidden=false;}
async function refresh(force){
  if(busy){pendingRefresh=true;return;}busy=true;
  try{
    const res=await fetch('/api/platform?project='+project);if(!res.ok)throw Error('Přehled se nepodařilo načíst.');
    data=await res.json();$('updated').textContent='Aktualizováno '+new Date(data.at).toLocaleTimeString('cs-CZ');
    $('pulse').className='pulse ok';$('error').hidden=true;render();
  }catch(e){$('pulse').className='pulse bad';showError(e);}
  finally{busy=false;if(pendingRefresh){pendingRefresh=false;void refresh(force);}}
}
function selectProject(next){
  if(next===project)return;project=next;store.set('project',project);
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
const statusText={added:['Přidáno do adminu','ok'],duplicate:['Už v adminu','muted'],partial:['Částečně přidáno','muted'],waiting:['Čeká na import','wait'],exported:['V exportu Zrobee','ok'],sent:['Odesláno do adminu','ok']};
function openLeads(s){
  scope={...s};
  const country=s.profile?null:data.view.countries.find(c=>c.code===s.country);
  $('leadsTitle').textContent=s.profile?'Kontakty profilu':'Kontakty podle termínů';
  $('leadsSub').textContent=s.profile?project+' · '+s.name+' · '+(s.profile.city||s.profile.name):project+' · '+s.name;
  const nav=$('termNav');nav.replaceChildren();
  const item=(label,count,value)=>{const b=node('button',null,'term-item');b.type='button';b.append(node('span',label),node('small',fmt(count)));
    b.setAttribute('aria-pressed',String((scope.term??scope.service??'')===value));
    b.onclick=()=>{if(s.profile)scope.service=value;else scope.term=value;for(const x of nav.children)x.setAttribute('aria-pressed',String(x===b));loadLeads();};nav.append(b);};
  if(s.profile){item('Všechny termíny',s.profile.terms.reduce((n,t)=>n+t.leads,0),'');for(const t of s.profile.terms)item(t.term,t.leads,t.service);}
  else{item('Všechny termíny',country.leads,'');for(const t of [...country.terms].sort((a,b)=>b.leads-a.leads))item(termLabel(t.term),t.leads,t.term);}
  $('leadSearch').value='';$('leadsDialog').showModal();loadLeads();
}
async function loadLeads(){
  const id=++leadRequest,q=$('leadSearch').value.trim();
  const url=new URL('/api/leads',location.href);
  if(scope.profile){url.searchParams.set('project','zrobee');url.searchParams.set('profile',scope.profile.id);if(scope.service)url.searchParams.set('service',scope.service);}
  else{url.searchParams.set('project','atmosferi');url.searchParams.set('country',scope.country);if(scope.term)url.searchParams.set('term',scope.term);}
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
  if(!scope.term&&!scope.service&&l.term)firm.append(node('span','přes „'+termLabel(l.term)+'“','muted small'));
  const mail=node('td');
  if(l.email){const a=node('a',l.email);a.href='mailto:'+l.email;mail.append(a);}
  if(l.phone)mail.append(node('span',l.phone,'muted small'));
  const city=node('td');city.append(node('span',l.city||'—'));if(l.foundFor)city.append(node('span','hledáno pro '+l.foundFor,'muted small'));
  const cat=node('td');
  const kind=l.kindName||(l.kind==='marketing'?'Marketingová agentura':l.kind==='architect'?'Architektonické studio':l.kind==='developer'?'Realitní developer':'');
  if(kind)cat.append(node('span',kind,'small'));
  for(const s of (l.specialty||'').split(/,\s*/).filter(Boolean))cat.append(node('span',s,'chip'));
  if(l.review)cat.append(node('span','k ověření','chip warn'));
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
