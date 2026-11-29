const reasons={email:'Kontakt s e-mailem',phoneOnly:'Pouze telefon',noContact:'Bez použitelného kontaktu',
  unreadable:'Web se nepodařilo přečíst',parseError:'Zpracování stránky se nedokončilo',robots:'Pravidla webu nebo nedostupné robots.txt',access:'Přístup odmítnut',
  rateLimited:'Web omezil počet požadavků',category:'Nepotvrzený obor',city:'Nepotvrzená obec',
  country:'Nepotvrzená země',identity:'Katalog nebo sdružení'};
export function renderOutcomes(container,rows=[],extra='',checks=[]) {
  const counts=Object.fromEntries(rows.map(r=>[r.outcome,r.n]));
  const checked=rows.reduce((n,r)=>n+(r.outcome==='foundEmail'?0:r.n),0);
  const summary=document.createElement('p');
  const fmt=new Intl.NumberFormat('cs-CZ');
  summary.textContent=[checked?'E-mail nalezen při '+fmt.format(counts.foundEmail || 0)+' z '+fmt.format(checked)+' kontrol ('+fmt.format(Math.round(100*(counts.foundEmail || 0)/checked))+' %). Obor a lokalitu splnilo '+fmt.format(counts.email || 0)+' kontrol s e-mailem.':'Podrobné měření začne první dokončenou dávkou.',extra].filter(Boolean).join(' ');
  const list=document.createElement('ul');list.className='outcomes';
  for(const [key,n] of Object.entries(counts).filter(([k])=>k!=='foundEmail').sort((a,b)=>b[1]-a[1])){
    const item=document.createElement('li'),value=document.createElement('strong');
    const label=document.createElement('span'),meter=document.createElement('meter');
    label.textContent=reasons[key] || key;value.textContent=fmt.format(n);
    meter.min=0;meter.max=checked;meter.value=n;meter.setAttribute('aria-label',label.textContent);
    item.append(label,value,meter);list.append(item);
  }
  const open=container.querySelector('details')?.open;
  container.replaceChildren(summary,list);
  if(checks.length) {
    const details=document.createElement('details'),title=document.createElement('summary'),items=document.createElement('ul');
    title.textContent='Poslední weby bez potvrzeného e-mailového kontaktu';items.className='items';
    for(const c of checks) {
      const li=document.createElement('li'),small=document.createElement('small');
      li.textContent=c.host+' · '+(reasons[c.outcome] || c.outcome);
      small.textContent=[new Date(c.at).toLocaleString('cs-CZ'),c.city,c.term,c.email_found?'E-mail na webu nalezen':''].filter(Boolean).join(' · ');
      li.append(small);items.append(li);
    }
    details.append(title,items);details.open=Boolean(open);container.append(details);
  }
}
