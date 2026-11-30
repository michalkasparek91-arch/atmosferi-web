const $=id=>document.getElementById(id);
const fmt=n=>Number(n||0).toLocaleString('cs-CZ');
const region=new Intl.DisplayNames('cs',{type:'region'});
const countryLabel=c=>{try{return region.of(c);}catch{return c;}};
const node=(tag,value,cls)=>{const el=document.createElement(tag);if(value!=null)el.textContent=value;if(cls)el.className=cls;return el;};
const link=(label,href,cls='action')=>{const el=node('a',label,cls);el.href=href;return el;};
const sum=(list,key)=>list.reduce((n,r)=>n+(r[key]||0),0);
const ago=at=>{if(!at)return 'zatím nikdy';const s=Math.max(0,Math.round((Date.now()-at)/1000));
  return s<60?'před '+s+' s':s<3600?'před '+Math.round(s/60)+' min':'před '+Math.round(s/3600)+' h';};
function meter(done,total){
  const wrap=node('div',null,'meter'),fill=node('span');
  fill.style.setProperty('width',(total?Math.min(100,done/total*100):0).toFixed(2)+'%');
  wrap.append(fill);wrap.setAttribute('role','img');wrap.setAttribute('aria-label',fmt(done)+' z '+fmt(total));return wrap;
}

const store={get(k){try{return localStorage.getItem(k);}catch{return null;}},set(k,v){try{localStorage.setItem(k,v);}catch{}}};
const params=new URLSearchParams(location.search);
let project=['Atmosferi','Zrobee'].includes(params.get('project'))?params.get('project'):store.get('project')==='Zrobee'?'Zrobee':'Atmosferi';
let country=params.get('country')||'';
let data,busy=false,saving=false;

const tones={'Sbírá':'run','Dokončeno':'done','Ve frontě':'idle','Připraveno':'idle','Pozastaveno':'off','Projekt vypnutý':'off','Země vypnutá':'off',
  'Sběrač neběží':'warn','Chyba sběrače':'warn','Chyba':'warn','Přerušeno':'warn','Čeká na opakování':'warn'};

function graph(id,items,empty){
  const max=Math.max(1,...items.map(x=>x[1]));
  $(id).replaceChildren(...items.map(([label,n],i)=>{
    const r=node('div',null,'bar'),track=node('div',null,'bar-track'),fill=node('span');
    fill.style.setProperty('width',(n/max*100).toFixed(2)+'%');if(i)fill.className='alt';
    track.append(fill);r.append(node('span',label,'bar-label'),track,node('b',fmt(n)));return r;}));
  if(!items.length)$(id).append(node('p',empty,'muted'));
}

function renderProjects(){
  for(const b of $('projects').querySelectorAll('button')){
    const p=data?.projects?.[b.dataset.project],selected=b.dataset.project===project;
    b.setAttribute('aria-selected',String(selected));b.tabIndex=selected?0:-1;
    b.querySelector('.dot').className='dot '+(!p?'':!p.on?'off':p.phase==='working'||p.phase==='finishing'?'on':['offline','error'].includes(p.phase)?'warn':'idle');
  }
}

function renderChips(info){
  const active=info.countries;
  if(country && !active.includes(country))country='';
  const chip=(label,code,extra)=>{const b=node('button',null,'chip'+(country===code?' selected':''));b.type='button';
    if(code){b.append(node('span',code,'code'));}b.append(node('span',label));if(extra!=null)b.append(node('small',fmt(extra)));
    b.setAttribute('aria-pressed',String(country===code));b.onclick=()=>{country=country===code&&code?'':code;render();};return b;};
  const counts=new Map();for(const r of data.rows.filter(r=>r.project===project))counts.set(r.country,(counts.get(r.country)||0)+1);
  $('chips').replaceChildren(chip('Všechny země',''),...active.map(c=>chip(countryLabel(c),c,counts.get(c)||0)));
  if(!active.length)$('chips').append(node('span','Žádná země není vybraná – projekt nemá kde sbírat.','muted'));
}

function renderLive(info,rows){
  const live=$('live'),atmos=project==='Atmosferi';
  let tone,title,sub;
  if(!info.on){tone='off';title='Sběr je vypnutý';sub='Zapni přepínač vpravo nahoře a '+project+' začne znovu sbírat.';}
  else if(!info.countries.length){tone='warn';title='Žádná vybraná země';sub='Přidej zemi přes tlačítko + vedle filtru zemí.';}
  else if(atmos){
    const c=info.current;
    if(info.phase==='working'||info.phase==='finishing'){tone='run';title=c?'Právě sbírá: '+c.name+' · '+countryLabel(c.country):'Sběrač pracuje';
      sub=(c?.total?'Obec hotová z '+Math.round(c.done/c.total*100)+' % ('+fmt(c.done)+' / '+fmt(c.total)+' dotazů) · ':'')+'poslední signál '+ago(info.heartbeat);}
    else if(info.phase==='offline'){tone='warn';title='Sběrač neodpovídá';sub='Panel ho sám zkusí znovu spustit. Poslední signál '+ago(info.heartbeat)+'.';}
    else if(info.phase==='error'){tone='warn';title='Poslední dávka skončila chybou';sub='Úloha se spustí znovu automaticky do minuty.';}
    else {tone='idle';title='Sběr je zapnutý · čeká na další dávku';sub='Poslední signál '+ago(info.heartbeat)+'.';}
    $('liveMeter').hidden=!c?.total;
    if(c?.total)$('liveMeterBar').style.setProperty('width',(c.done/c.total*100).toFixed(1)+'%');
  } else {
    $('liveMeter').hidden=true;
    if(info.active){tone='run';title='Sbírá '+info.active+' '+(info.active===1?'profil':info.active<5?'profily':'profilů');sub='Poslední stránka '+ago(info.heartbeat)+'.';}
    else{tone='idle';title='Sběr je zapnutý · žádný aktivní profil';sub='Spusť profil v tabulce níže nebo založ nový běh.';}
  }
  live.className='live '+tone;$('liveTitle').textContent=title;$('liveSub').textContent=sub;
}

function render(){
  if(!data)return;
  const info=data.projects[project],atmos=project==='Atmosferi';
  renderProjects();renderChips(info);
  $('power').checked=info.on;$('powerBox').classList.toggle('on',info.on);
  $('powerLabel').textContent=info.on?'Sběr zapnutý':'Sběr vypnutý';
  $('powerHint').textContent=info.on?'Projekt sbírá na pozadí':'Nic se nesbírá';
  const rows=data.rows.filter(r=>r.project===project&&(!country||r.country===country));
  renderLive(info,rows);
  const rc=info.recheck;
  $('recheck').hidden=!rc?.total;
  if(rc?.total){
    const left=rc.total-rc.done;
    $('recheckBar').style.setProperty('width',(rc.done/rc.total*100).toFixed(1)+'%');
    $('recheckFound').textContent=fmt(rc.emails);
    $('recheckSub').textContent=fmt(rc.done)+' / '+fmt(rc.total)+' webů prověřeno novou logikou'+(left?' · zbývá '+fmt(left)+(info.on?'':' (projekt je vypnutý)'):' · hotovo')+(rc.phones?' · '+fmt(rc.phones)+' jen s telefonem':'');
  }
  const traffic=rows.flatMap(r=>r.traffic),checks=sum(traffic,'checks'),contacts=sum(traffic,'contacts');
  const retry=sum(rows,'retry')+rows.filter(r=>r.state==='Čeká na opakování').length;
  const metrics=atmos?[['Nové v adminu · 24 h',data.imported,'accent'],['Prověřené weby · 24 h',checks],['Nálezy kontaktů · 24 h',contacts],['K opakování',retry]]:
    [['Záznamy v exportech',data.exported,'accent'],['Prověřené weby · 24 h',checks],['Nálezy kontaktů · 24 h',contacts],['K opakování',retry]];
  $('metrics').replaceChildren(...metrics.map(([label,n,cls])=>{const e=node('article',null,cls);e.append(node('small',label),node('b',fmt(n)));return e;}));
  const totals=new Map();for(const r of traffic)totals.set(r.source,(totals.get(r.source)||0)+r.checks);
  graph('sources',[...totals].sort((a,b)=>b[1]-a[1]),'Pro tento výběr nejsou zaznamenané kontroly.');
  graph('outcomes',[['Prověřené weby',checks],['S kontaktem',contacts]],'');
  $('rate').textContent=checks?'Úspěšnost '+(contacts/checks*100).toLocaleString('cs-CZ',{maximumFractionDigits:1})+' % webů s kontaktem':'';
  $('history').href=atmos?'/atmosferi#prehled':'/zrobee#prehled';
  $('runsSub').textContent=atmos?'Bing Maps '+fmt(data.maps.cards)+' karet · '+fmt(data.maps.errors)+' dotazů k opakování':'Profily sběru pro export do Zrobee';
  $('rows').replaceChildren();
  for(const r of rows){
    const tr=node('tr'),name=node('td'),state=node('td'),coverage=node('td'),actions=node('td','','actions');
    name.append(node('b',r.name),node('small',r.country?countryLabel(r.country):'Původní zdroj','sub'));
    const badge=node('span',null,'badge '+(tones[r.state]||'idle'));badge.append(node('i'),node('span',r.state));state.append(badge);
    if(r.total){coverage.append(node('span',fmt(r.done)+' / '+fmt(r.total)+' '+r.unit,'cov'),meter(r.done,r.total));}else coverage.textContent='—';
    actions.append(link('Detail',atmos?'/atmosferi?country='+encodeURIComponent(r.country)+'#plan':'/zrobee#profily'));
    if(!atmos&&!r.native&&r.done!==r.total){const b=node('button',r.enabled?'Pozastavit':'Spustit','action');b.type='button';
      b.onclick=async()=>{b.disabled=true;try{const res=await fetch('/api/profiles',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:r.id,action:r.enabled?'pause':'start'})});if(!res.ok)throw Error((await res.json()).error);await refresh();}catch(e){showError(e);}finally{b.disabled=false;}};actions.append(b);}
    tr.append(name,state,coverage,node('td',r.city||'—'),node('td',fmt(sum(r.traffic,'checks')),'num'),node('td',fmt(sum(r.traffic,'contacts')),'num'),actions);$('rows').append(tr);
  }
  if(!rows.length){const tr=node('tr'),td=node('td',country?'V zemi '+countryLabel(country)+' zatím není žádný běh.':'Projekt zatím nemá žádný běh. Založ ho tlačítkem „+ Nový běh“.','empty');td.colSpan=7;tr.append(td);$('rows').append(tr);}
}

function showError(e){$('error').textContent=e.message;$('error').hidden=false;}
async function refresh(){
  if(busy)return;busy=true;
  try{const res=await fetch('/api/platform');if(!res.ok)throw Error('Přehled se nepodařilo aktualizovat.');data=await res.json();
    $('updated').textContent='Aktualizováno '+new Date(data.at).toLocaleTimeString('cs-CZ');$('pulse').className='pulse ok';$('error').hidden=true;render();
  }catch(e){$('pulse').className='pulse bad';showError(e);}finally{busy=false;}
}
async function patchProject(body){
  const res=await fetch('/api/projects/'+project.toLowerCase(),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const payload=await res.json().catch(()=>({}));
  if(!res.ok){await refresh();throw Error(payload.error||'Změnu se nepodařilo uložit.');}
  data=payload;render();
}

function selectProject(next){
  project=next;store.set('project',project);country='';
  const url=new URL(location.href);url.searchParams.set('project',project);url.searchParams.delete('country');history.replaceState(null,'',url);
  render();
}
$('projects').addEventListener('click',e=>{const b=e.target.closest('button[data-project]');if(b)selectProject(b.dataset.project);});
$('projects').addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
  selectProject(project==='Atmosferi'?'Zrobee':'Atmosferi');$('projects').querySelector('[aria-selected="true"]').focus();});

$('power').onchange=async()=>{
  if(saving)return;saving=true;const on=$('power').checked;$('power').disabled=true;
  try{await patchProject({on});}catch(e){showError(e);}finally{saving=false;$('power').disabled=false;}
};

function countryCount(){const n=$('countryGrid').querySelectorAll('input:checked').length;$('countryCount').textContent=n+' vybráno';$('saveCountries').disabled=!n;}
$('editCountries').onclick=()=>{
  if(!data)return;const info=data.projects[project];
  $('countryTitle').textContent='Země projektu '+project;
  $('countryHint').textContent=project==='Atmosferi'?'Zaškrtni země, ve kterých má sběrač hledat firmy a importovat je do adminu. Nová země začne s výchozími městy a výrazy, upravit je můžeš v detailu plánu.':
    'Zaškrtni země, ve kterých mají běžet profily Zrobee. Profily v ostatních zemích se pozastaví, dokud zemi znovu nezaškrtneš.';
  $('countryGrid').replaceChildren(...info.available.map(({code,name})=>{
    const l=node('label',null,'country-option'),input=node('input');input.type='checkbox';input.value=code;input.checked=info.countries.includes(code);
    input.onchange=countryCount;l.append(input,node('span',code,'code'),node('span',countryLabel(code)||name));return l;}));
  $('countryError').hidden=true;countryCount();$('countryDialog').showModal();
};
$('allCountries').onclick=()=>{$('countryGrid').querySelectorAll('input').forEach(i=>i.checked=true);countryCount();};
$('noCountries').onclick=()=>{$('countryGrid').querySelectorAll('input').forEach(i=>i.checked=false);countryCount();};
$('countryForm').addEventListener('submit',async e=>{
  if(e.submitter?.value!=='save')return;
  e.preventDefault();
  const countries=[...$('countryGrid').querySelectorAll('input:checked')].map(i=>i.value);
  $('saveCountries').disabled=true;
  try{await patchProject({countries});$('countryDialog').close();}
  catch(err){$('countryError').textContent=err.message;$('countryError').hidden=false;}
  finally{$('saveCountries').disabled=false;}
});

function configure(){const atmos=$('destination').value==='Atmosferi';$('configure').href=atmos?'/atmosferi#plan':'/zrobee#new-profile';$('configure').textContent=atmos?'Nastavit plán sběru':'Vytvořit profil';$('hint').textContent=atmos?'Vyber zemi a obory pro import do akvizičního adminu.':'Vyber zemi, lokalitu a podkategorii pro export do profilu.';}
$('destination').onchange=configure;$('new').onclick=()=>{$('destination').value=project;configure();$('editor').showModal();};

if(['#plan','#historie','#prehled'].includes(location.hash))location.replace('/atmosferi'+location.search+location.hash);
else{void refresh();setInterval(()=>{if(!document.hidden)void refresh();},20000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});}
