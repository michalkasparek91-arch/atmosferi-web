const project=document.body.dataset.project;
const atmos=project==='atmosferi';
const root=document.getElementById('analytics');
const groups=atmos?{source:'Zdroj',category:'Obor',city:'Obec'}:{category:'Kategorie',source:'Vyhledávač',profile:'Profil'};
const metrics=atmos?{imports:'Importy do adminu',checks:'Kontroly webů',contacts:'Nalezené kontakty'}:
  {contacts:'Nalezené kontakty',checks:'Kontroly webů',imports:'Hlášené zápisy do CRM'};
const number=new Intl.NumberFormat('cs-CZ');
const stamp=new Intl.DateTimeFormat('cs-CZ',{day:'numeric',month:'short'});
const fullDate=new Intl.DateTimeFormat('cs-CZ',{weekday:'short',day:'numeric',month:'long'});
const localDate=day=>new Date(day+'T12:00:00');
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
function picker(label,choices){
  const select=node('select');select.setAttribute('aria-label',label);
  select.replaceChildren(...Object.entries(choices).map(([key,value])=>new Option(value,key)));
  return select;
}
function view(){
  const raw=location.hash.slice(1);
  const name=raw==='new-profile'?'profily':raw || 'prehled';
  const views=[...document.querySelectorAll('[data-view]')];
  const chosen=views.some(v=>v.dataset.view===name)?name:'prehled';
  for(const v of views)v.hidden=v.dataset.view!==chosen;
  for(const link of document.querySelectorAll('.view-nav a')){
    if(link.hash==='#'+chosen) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  if(raw==='new-profile')requestAnimationFrame(()=>document.getElementById('new-profile')?.scrollIntoView());
}
window.addEventListener('hashchange',view);view();

const trend=node('section',null,'trend chart-card');
const head=node('div',null,'chart-head'),heading=node('h2','Vývoj sběru');
const period=picker('Období grafu',{'week':'7 dní','month':'30 dní'});
head.append(heading,period);
const controls=node('div',null,'chart-controls'),metric=picker('Ukazatel vývoje',metrics);
const total=node('strong','—','trend-total'),unit=node('span','','trend-unit');
controls.append(total,unit,metric);
const plot=node('div',null,'plot'),canvas=node('canvas');
canvas.setAttribute('aria-label','Denní hodnoty grafu. Stejné údaje jsou v tabulce pod grafem.');
canvas.setAttribute('role','img');canvas.tabIndex=0;
const tip=node('output',null,'chart-tip');tip.hidden=true;
const empty=node('div','Načítám historii…','plot-empty');
plot.append(canvas,empty,tip);
const details=node('details',null,'chart-data'),summary=node('summary','Denní hodnoty'),rows=node('tbody');
const table=node('table'),thead=node('thead'),titles=node('tr');
titles.append(node('th','Datum'),node('th','Počet'));thead.append(titles);table.append(thead,rows);
details.append(summary,table);trend.append(head,controls,plot,details);

const split=node('section',null,'chart-card split'),sideHead=node('div',null,'chart-head');
const group=picker('Členění kontaktů',groups);
sideHead.append(node('h2',atmos?'Odkud jsou kontakty':'Kontakty v exportech'),group);
const note=node('p',atmos?'Nálezy podle zdroje, oboru nebo obce za celou historii. Opakovaný nález se započítá znovu.':
  'Uložené záznamy vyhledávacích profilů za celou historii. Každý záznam patří k profilu a podkategorii.','section-note');
const bars=node('div',null,'breakdown'),more=node('button','','text-button');more.type='button';more.hidden=true;
const splitTotal=node('div',null,'split-total');
split.append(sideHead,splitTotal,bars,more,note);
root.className='chart-grid';root.append(trend,split);
let data,days=[],point=-1,visibleGroups=5;
const checkDetail=node('div');
trend.append(checkDetail);
let detailRequest=0;
async function showChecks(day,city='',outcome='',cursors=['']){
  const version=++detailRequest;
  checkDetail.textContent='Načítám kontroly…';
  try {
    const response=await fetch('/api/daily-checks?'+new URLSearchParams({project,day,city,outcome,before:cursors.at(-1)}));
    if(!response.ok) throw Error();
    const checks=await response.json();
    if(version!==detailRequest)return;
    const reasons={email:'E-mail potvrzen',phoneOnly:'Pouze telefon',category:'Nepotvrzený obor',city:'Nepotvrzená obec',country:'Nepotvrzená země',identity:'Katalog nebo sdružení',robots:'Pravidla webu',access:'Přístup odmítnut',rateLimited:'Omezení zdroje',noContact:'Bez kontaktu',unreadable:'Nedostupný web',parseError:'Chyba zpracování'};
    const list=node('ul');
    for(const c of checks){
      const item=node('li',[c.host,c.city,c.term,reasons[c.outcome] || c.outcome].filter(Boolean).join(' · '));
      for(const [url,label] of [[c.url,'Nalezená stránka'],[c.evidence_url,'Zdroj kontaktu']]){
        if(!/^https?:\/\//i.test(url || ''))continue;
        const link=node('a',label);link.href=url;link.target='_blank';link.rel='noopener noreferrer';item.append(' · ',link);
      }
      if(c.repeatable && c.outcome!=='email'){
        const button=node('button','Zopakovat kontrolu'),status=node('span');
        status.setAttribute('aria-live','polite');
        const describe=(r,inserted)=>{
          const delivery=r.batch?(inserted==null?'Čeká na potvrzení adminu':inserted?'Admin přidal kontakt':'Admin potvrdil bez nového záznamu'):
            r.destination==='profile'?'Uloženo v exportu profilu':r.destination==='missingProfile'?'Chybí původní cílový profil':'';
          return [new Date(r.at).toLocaleString('cs-CZ'),reasons[r.outcome] || r.outcome,r.email,delivery].filter(Boolean).join(' · ');
        };
        if(c.result)status.textContent=describe(JSON.parse(c.result),c.inserted);
        button.onclick=async()=>{
          button.disabled=true;status.textContent=' Kontroluji web…';
          try{
            const res=await fetch('/api/recheck',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({project,id:c.id,at:c.at})});
            const result=await res.json();
            if(!res.ok)throw Error(result.error);
            status.textContent=describe(result);
          }catch(error){status.textContent=' '+error.message;}finally{button.disabled=false;}
        };
        item.append(' ',button,status);
      }
      list.append(item);
    }
    const form=node('form'),place=node('input'),reason=node('select'),submit=node('button','Filtrovat');
    place.placeholder='Přesný název obce';place.setAttribute('aria-label','Obec');place.value=city;
    reason.setAttribute('aria-label','Výsledek kontroly');
    for(const [key,label] of Object.entries({'':'Všechny výsledky',...reasons})){
      const option=node('option',label);option.value=key;reason.append(option);
    }
    reason.value=outcome;
    form.append(place,reason,submit);
    form.onsubmit=e=>{e.preventDefault();void showChecks(day,place.value.trim(),reason.value);};
    const nav=node('div');
    if(cursors.length>1){
      const prev=node('button','Novější kontroly');prev.onclick=()=>void showChecks(day,city,outcome,cursors.slice(0,-1));nav.append(prev);
    }
    if(checks.length===100){
      const last=checks.at(-1),next=node('button','Starší kontroly');next.onclick=()=>void showChecks(day,city,outcome,[...cursors,last.at+':'+last.id]);nav.append(next);
    }
    checkDetail.replaceChildren(node('strong',fullDate.format(localDate(day))),form,node('p',checks.length?'Strana '+cursors.length+' · '+checks.length+' kontrol':'Pro tento výběr nejsou další kontroly.'),list,nav);
  }catch{if(version===detailRequest)checkDetail.textContent='Detail kontrol se nepodařilo načíst.';}
}
function breakdown(){
  const all=data?.breakdowns[group.value] || [];
  const count=all.reduce((n,r)=>n+r.n,0);
  splitTotal.replaceChildren(node('strong',number.format(count)),node('span',atmos?'nálezů celkem':'záznamů celkem'));
  bars.replaceChildren();
  if(!all.length){
    bars.append(node('p',atmos?'Zatím nejsou evidovány nálezy.':'Po uložení prvních kontaktů se zde zobrazí jejich rozdělení.','empty-note'));
    if(!atmos){const link=node('a','Otevřít profily →','text-button');link.href='#profily';bars.append(link);}
  }
  for(const [i,r] of all.slice(0,visibleGroups).entries()){
    const row=node('div',null,'bar-row'),label=node('div',null,'bar-label'),track=node('meter');
    label.append(node('span',r.name),node('small',number.format(Math.round(100*r.n/count))+' %'),node('b',number.format(r.n)));
    track.min=0;track.max=count;track.value=r.n;
    track.setAttribute('aria-label',r.name+' · '+number.format(r.n)+' z '+number.format(count));
    track.dataset.tone=String(i%4);
    row.append(label,track);bars.append(row);
  }
  more.hidden=all.length<=5;more.textContent=visibleGroups>=all.length?'Zobrazit méně':'Další položky ('+number.format(all.length-visibleGroups)+')';
}
function renderTrend(){
  days=(data?.days || []).slice(period.value==='week'?-7:-30);
  const values=days.map(d=>d[metric.value]).filter(Number.isFinite);
  total.textContent=values.length?number.format(values.reduce((a,b)=>a+b,0)):'—';
  unit.textContent=values.length?'za období':'';
  empty.hidden=values.length>0;empty.textContent='Pro tento ukazatel zatím nejsou měření.';
  const tr=days.map(d=>{
    const r=node('tr'),date=node('td',fullDate.format(localDate(d.day)));
    if(metric.value==='checks' && d.checks>0){
      const button=node('button',date.textContent,'text-button');
      button.type='button';button.onclick=()=>void showChecks(d.day);date.replaceChildren(button);
    }
    r.append(date,node('td',d[metric.value]==null?'Bez měření':number.format(d[metric.value])));return r;
  });
  rows.replaceChildren(...tr);point=-1;tip.hidden=true;draw();
}
const inset={left:42,right:13,top:12,bottom:27};
function draw(){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const ratio=window.devicePixelRatio || 1;
  canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);
  if(!days.length || !empty.hidden)return;
  const values=days.map(d=>d[metric.value]);
  const high=Math.max(1,...values.filter(Number.isFinite));
  const base=Math.pow(10,Math.floor(Math.log10(high)));
  const max=Math.ceil(high/base)*base;
  const left=inset.left,right=w-inset.right,bottom=h-inset.bottom;
  const x=i=>left+(right-left)*i/Math.max(1,days.length-1),y=v=>bottom-(bottom-inset.top)*v/max;
  ctx.font='11px "Panel Sans", system-ui';ctx.fillStyle='#c5cfc8';ctx.textAlign='right';ctx.textBaseline='middle';
  for(const v of [...new Set([0,Math.round(max/2),max])]){
    ctx.beginPath();ctx.strokeStyle='#ffffff29';ctx.moveTo(left,y(v));ctx.lineTo(right,y(v));ctx.stroke();
    ctx.fillText(number.format(v),left-7,y(v));
  }
  const line=atmos?'#c6ed92':'#ecd1ff';
  const fill=ctx.createLinearGradient(0,inset.top,0,bottom);
  fill.addColorStop(0,atmos?'#c6ed9259':'#dac3f259');fill.addColorStop(1,'#ffffff02');
  let begin=0;
  while(begin<values.length){
    if(values[begin]==null){begin++;continue;}
    let end=begin;
    while(end+1<values.length && values[end+1]!=null)end++;
    const path=new Path2D();path.moveTo(x(begin),y(values[begin]));
    for(let i=begin+1;i<=end;i++)path.lineTo(x(i),y(values[i]));
    const area=new Path2D(path);area.lineTo(x(end),bottom);area.lineTo(x(begin),bottom);area.closePath();ctx.fillStyle=fill;ctx.fill(area);
    ctx.strokeStyle=line;ctx.lineWidth=2.5;ctx.lineJoin='round';ctx.stroke(path);
    if(days.length===7 || begin===end){ctx.fillStyle=line;for(let i=begin;i<=end;i++){ctx.beginPath();ctx.arc(x(i),y(values[i]),3,0,2*Math.PI);ctx.fill();}}
    begin=end+1;
  }
  const labels=w<420?3:5;
  ctx.fillStyle='#c5cfc8';ctx.textBaseline='bottom';
  for(let n=0;n<labels;n++){
    const idx=Math.round((days.length-1)*n/(labels-1));ctx.textAlign=n===0?'left':n===labels-1?'right':'center';
    ctx.fillText(stamp.format(localDate(days[idx].day)),x(idx),h-2);
  }
  if(point>=0){
    ctx.beginPath();ctx.setLineDash([3,4]);ctx.strokeStyle='#ffffff95';ctx.lineWidth=1;ctx.moveTo(x(point),inset.top);ctx.lineTo(x(point),bottom);ctx.stroke();
    tip.textContent=stamp.format(localDate(days[point].day))+' · '+(values[point]==null?'Bez měření':number.format(values[point]));
    tip.hidden=false;
  }
}
canvas.onpointermove=e=>{
  const box=canvas.getBoundingClientRect();
  if(!days.length || !empty.hidden)return;
  point=Math.max(0,Math.min(days.length-1,Math.round((e.clientX-box.left-inset.left)/(box.width-inset.left-inset.right)*(days.length-1))));draw();
};
canvas.onpointerleave=canvas.onblur=()=>{point=-1;tip.hidden=true;draw();};
canvas.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight'].includes(e.key) || !empty.hidden)return;
  e.preventDefault();point=Math.max(0,Math.min(days.length-1,point+(e.key==='ArrowLeft'?-1:1)));draw();
};
metric.onchange=period.onchange=renderTrend;group.onchange=()=>{visibleGroups=5;breakdown();};
more.onclick=()=>{visibleGroups=visibleGroups>=data.breakdowns[group.value].length?5:visibleGroups+15;breakdown();};
new ResizeObserver(draw).observe(plot);
let pending=false;
async function refresh(){
  if(pending || document.hidden || root.closest('[hidden]'))return;
  pending=true;
  try {
    const res=await fetch('/api/analytics/'+project);if(!res.ok)throw Error();
    data=await res.json();renderTrend();breakdown();
  } catch {
    if(!data){empty.textContent='Grafy se nepodařilo načíst. Pokus se zopakuje.';bars.textContent='Data nejsou dostupná.';}
  } finally {pending=false;}
}
void refresh();setInterval(refresh,60000);window.addEventListener('hashchange',refresh);document.addEventListener('visibilitychange',refresh);
