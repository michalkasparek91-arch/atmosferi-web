import { renderOutcomes } from './outcomes.js';
const select = (id) => document.getElementById(id);
const number = new Intl.NumberFormat('cs-CZ');
const dates = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'short', timeStyle: 'short' });
const words = { pending: 'Čeká', running: 'Probíhá', done: 'Prohledáno', retry: 'Zkusí se znovu', disabled: 'Pozastaveno' };
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const stamp = (value) => value ? dates.format(new Date(value)) : '—';
const chip = (status, label = words[status]) => `<span class="chip ${escape(status)}">${escape(label)}</span>`;
const amount = (value) => number.format(value || 0);
let page = 0;
let plan;
let requestVersion = 0;
let debounce;
let mutation = false;
let scope;
let importsPage = 0;
let historyNext;
const historyPages = [null];
const categories = ['marketing', 'architect', 'developer'];

async function api(path, body) {
  const response = await fetch(path, body ? {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : undefined);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function notify(message, error = false) {
  const notice = select('notice');
  notice.textContent = message;
  notice.hidden = !message;
  notice.classList.toggle('error', error);
}

function renderPlan(data) {
  plan = data;
  select('import-day').textContent=amount(data.importedDay);
  const speed=data.timing;
  if(speed?.batches) select('speed-summary').textContent=[
    amount(speed.sites)+' kontrol webů v '+amount(speed.batches)+' dávkách',
    amount(speed.reusedPages)+' stránek z mezipaměti',
    'Vyhledávání '+amount(Math.round(speed.searchMs/1000))+' s',
    'Kontroly webů '+amount(Math.round(speed.webMs/1000))+' s'
  ].join(' · ');
  else select('speed-summary').textContent='Za poslední hodinu zatím není dokončená měřená dávka.';
  renderOutcomes(select('web-outcomes'),data.webOutcomes,'Admin za 24 hodin potvrdil '+amount(data.importedDay)+' nových kontaktů.',data.webChecks);
  if (scope) renderCatalog(select('edit-country').value);
  const { counts, current, registry } = data;
  if (registry) {
    select('registry').innerHTML = `Německo · ${amount(registry.count)} obcí · <a href="https://www.destatis.de/DE/Themen/Laender-Regionen/Regionales/Gemeindeverzeichnis/_inhalt.html" target="_blank" rel="noopener noreferrer">Destatis</a> ${escape(registry.date)}`;
  } else select('registry').textContent = 'Čeká se na načtení registru obcí.';
  select('kinds').disabled = false;
  for (const checkbox of select('kinds').querySelectorAll('input')) checkbox.checked = data.kinds.includes(checkbox.value);
  renderCoverage(data.coverage);
  if (data.recentImports) {
    select('import-rate').textContent = amount(data.recentImports.inserted);
    select('rate-since').textContent = 'Od ' + stamp(data.recentImports.since);
  }
  select('current').textContent = current?.name ?? '—';
  const waiting = current?.retry_at && !current.ready && !current.running;
  select('current-detail').textContent = current
    ? `${amount(current.done)} z ${amount(current.total)} dotazů hotovo${waiting ? ` · opakování od ${stamp(current.retry_at)}` : ''}`
    : '';
  const countryFilter = select('land');
  if (countryFilter.options.length === 1) {
    for (const land of data.states) countryFilter.add(new Option(land, land));
  }
  const matched = data.rows[0]?.matched ?? 0;
  select('matched').textContent = `${amount(matched)} obcí`;
  const openMunicipalities = new Set([...select('municipalities').querySelectorAll('details[open] [data-ags]')].map(row=>row.dataset.ags));
  select('municipalities').innerHTML = data.rows.length ? data.rows.map((row) => {
    const status = !row.enabled ? 'disabled' : row.running ? 'running' : row.retry ? 'retry' : row.done === row.total && row.total ? 'done' : row.touched ? 'partial' : 'pending';
    const area = [row.country, row.district !== row.name ? row.district : '', row.land, row.country === 'DE' ? row.ags : ''].filter(Boolean).join(' · ');
    return `<tr><td><strong>${escape(row.name)}</strong><small>${escape(area)}</small></td>
      <td>${chip(status, status === 'partial' ? 'Rozpracováno' : words[status])}</td><td>${amount(row.done)} / ${amount(row.total)}</td><td>${amount(row.contacts)}</td>
      <td>${escape(stamp(row.last))}</td><td>${row.preview ? 'Návrh plánu' : `<details ${openMunicipalities.has(row.ags)?'open':''}><summary>Spravovat</summary><div class="row-buttons" data-ags="${escape(row.ags)}">
      <button class="button secondary" type="button" data-action="priority" aria-pressed="${Boolean(row.priority)}">${row.priority ? 'Odebrat prioritu' : 'Přednostně'}</button>
      <button class="button secondary" type="button" data-action="enabled" aria-pressed="${Boolean(row.enabled)}">${row.enabled ? 'Pozastavit' : 'Povolit'}</button>
      <button class="button secondary" type="button" data-action="rescan" ${row.running ? 'disabled' : ''}>Znovu</button></div></details>`}</td></tr>`;
  }).join('') : '<tr><td colspan="6">Žádné obce pro tento filtr.</td></tr>';
  select('page').textContent = `${page + 1} / ${Math.max(1, Math.ceil(matched / 25))}`;
  select('previous').disabled = page === 0;
  select('next').disabled = (page + 1) * 25 >= matched;
  select('activity').innerHTML = data.activity.map((job) => `<li><strong>${escape(job.name)}</strong> · ${escape(job.term)} ${chip(job.status, job.status === 'pending' && job.more_pages ? 'Čeká na další stranu' : undefined)}
    <small>${escape(stamp(job.started))} · ${amount(job.pages)} stran výsledků · ${amount(job.matches)} webů ve výsledcích · ${amount(job.fetched)} načtených · ${amount(job.contacts)} kontaktů</small>
    ${job.error ? `<small>${escape(job.error)}</small>` : ''}</li>`).join('') || '<li>Zatím žádné dotazy.</li>';
}

const coverageGroups = [['done','Prohledáno','done'],['partial','Rozpracováno','partial'],['waiting','Nezahájeno','pending'],['disabled','Pozastaveno','disabled']];
function renderCoverage(stats) {
  if (!stats) return;
  select('covered').textContent = amount(stats.done) + ' / ' + amount(stats.total);
  select('queries').textContent = amount(stats.completeQueries) + ' / ' + amount(stats.queries);
  select('queries-bar').max = stats.queries || 1;
  select('queries-bar').value = stats.completeQueries;
  const band = select('coverage-band');
  band.replaceChildren();
  const key = select('coverage-key');
  for (const [name,label,filter] of coverageGroups) {
    if (stats[name]) {
      const segment = document.createElement('span');
      segment.className = 'tone-' + name;
      segment.style.flexGrow = stats[name];
      band.append(segment);
    }
    let button = key.querySelector('[data-filter="'+filter+'"]');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.dataset.filter = filter;
      button.innerHTML = '<i aria-hidden="true" class="tone-'+name+'"></i>'+label+' <b></b>';
      key.append(button);
    }
    button.querySelector('b').textContent = amount(stats[name]);
    button.setAttribute('aria-pressed',String(select('status').value === filter));
  }
}
select('coverage-key').addEventListener('click',event=>{
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  select('status').value = select('status').value === button.dataset.filter ? '' : button.dataset.filter;
  page=0; void refresh();
});

function renderImports(data, exports) {
  select('imports-back').disabled = importsPage === 0;
  select('imports-more').disabled = (importsPage + 1) * 12 >= data.pending + data.imported;
  select('waiting').textContent = amount(data.pending);
  select('processed').textContent = `Zpracovaných dávek: ${amount(data.imported)}`;
  const container = select('imports');
  const opened = new Set([...container.querySelectorAll('details[open]')].map((entry) => entry.dataset.batch));
  container.innerHTML = data.recent.map((batch) => `<details data-batch="${escape(batch.name)}" ${opened.has(batch.name) ? 'open' : ''}>
    <summary>${escape(stamp(batch.at))} · ${amount(batch.count)} kontaktů ${chip(batch.status, batch.status === 'pending' ? 'Čeká na import' : 'Zpracováno')}</summary>
    ${batch.receipt ? `<p>Admin potvrdil ${amount(batch.receipt.inserted)} nových z ${amount(batch.count)} · ${escape(stamp(batch.receipt.confirmed))}</p>` : ''}
    <ul class="items">${batch.companies.map((entry) => `<li>${escape(entry.company)}<small>${escape([entry.category, entry.specialty, entry.city, entry.website, entry.result].filter(Boolean).join(' · '))}</small></li>`).join('')}</ul>
    </details>`).join('') || '<p>Fronta je prázdná.</p>';
  select('exports').innerHTML = exports.map((name) => `<li><a href="/download/${encodeURIComponent(name)}" download>${escape(name)}</a></li>`).join('') || '<li>Zatím bez exportů.</li>';
}

function renderHistory(data) {
  historyNext = data.next;
  select('history-back').disabled = historyPages.length === 1;
  select('history-more').disabled = !historyNext;
  select('history').innerHTML = data.rows.map(row => `<li><strong>${escape(row.name)} · ${escape(row.country)}</strong> · ${escape(row.term)} ${chip(row.status, row.status === 'pending' ? 'Pokračuje další stranou' : undefined)}
    <small>${stamp(row.finished)} · ${row.fallback_reason ? escape(row.fallback_reason)+' → ' : ''}${row.engine ? escape(({bing:'Bing',seznam:'Seznam',overture:'Overture Places',serper:'Serper'})[row.engine] || row.engine) + ' · ' : ''}stran v dávce ${amount(row.pages)} · zkontrolovaných webů ${amount(row.fetched)} · nalezených kontaktů ${amount(row.contacts)}</small>
    ${row.error ? '<small>' + escape(row.error) + '</small>' : ''}</li>`).join('') || '<li>První záznam se objeví po dokončení další dávky. Starší importy najdeš v části Import a export.</li>';
}

function renderCountry() {
  const country = select('edit-country').value;
  const config = scope.markets[country];
  select('country-enabled').checked = scope.active.includes(country);
  select('country-enabled').disabled = false;
  select('active-summary').textContent = 'Ve sběru · '+scope.active.map(code=>scope.markets[code].name).join(', ');
  select('country-basis').textContent = country === 'DE' ? 'Obce německého registru zařazené do plánu' : 'Pokrytí obcí v nastaveném seznamu pro '+config.name;
  select('land-label').hidden = country !== 'DE';
  for (const kind of categories) select('term-' + kind).value = config.keywords[kind].join('\n');
  select('scope-cities').value = config.cities.join('\n');
  select('city-label').hidden = country === 'DE';
  select('scope-overture').checked = config.overture;
  renderCatalog(country);
  select('city-hint').textContent = country === 'DE' ? 'Výrazy se procházejí ve všech povolených obcích registru Destatis.' : 'Sběr projde uvedené obce. Přidej další města či obce, které chceš pokrýt.';
}

function renderCatalog(country) {
  const catalog = plan?.catalogSettings?.['overture_coverage_'+country] ?? scope.markets[country].catalog;
  const update = plan?.catalogSettings?.['overture_refresh_'+country];
  select('catalog-attribution').hidden = !catalog?.boundaries;
  select('boundary-year').textContent = catalog?.boundaryYear ?? '';
  const coverage = catalog
    ? `Vydání ${catalog.release} · ${amount(catalog.sites)} webů v ${amount(catalog.municipalities)} obcích · podle hranic přiřazeno ${amount(catalog.geometry)} adres. Z ${amount(catalog.listings)} adres čeká na přiřazení ${amount(catalog.unmatched)} (neznámá obec ${amount(catalog.unknown)}, shodné názvy ${amount(catalog.ambiguous)}, rozpor s mapou ${amount(catalog.conflict)}).`
    : 'Statistika pokrytí se zobrazí po načtení katalogu pro tuto zemi.';
  const status = { loading:'Načítá se katalog.', waiting:'Čeká na dokončení dávky sběru.', error:'Obnova se zopakuje. ' + (update?.detail ?? ''), ready:'' };
  select('catalog-coverage').textContent = [coverage,status[update?.status]].filter(Boolean).join(' ');
}

function renderScope(config, selected) {
  scope = config;
  const picker = select('edit-country');
  picker.replaceChildren(...Object.entries(scope.markets).map(([code, market]) => new Option(market.name, code)));
  const requested=new URLSearchParams(location.search).get('country');
  picker.value = selected || (Object.hasOwn(scope.markets,requested)?requested:scope.active[0]);
  picker.disabled = false;
  select('save-scope').disabled = true;
  select('reset-scope').hidden = true;
  renderCountry();
}

select('edit-country').addEventListener('change', () => {
  page=0;
  for (const id of ['query','land','status','country-message','scope-message']) {
    if (id.endsWith('message')) select(id).textContent=''; else select(id).value='';
  }
  renderCountry();
  select('covered').textContent='…';
  select('queries').textContent='…';
  select('queries-bar').removeAttribute('value');
  select('coverage-band').replaceChildren();
  select('coverage-key').replaceChildren();
  select('municipalities').replaceChildren();
  void refresh();
});
select('country-enabled').addEventListener('change', async event => {
  const country = select('edit-country').value, toggle = event.target;
  const active = toggle.checked ? [...new Set([...scope.active,country])] : scope.active.filter(code=>code!==country);
  if (!active.length || mutation) {
    toggle.checked = scope.active.includes(country);
    select('country-message').textContent = mutation ? 'Probíhá ukládání.' : 'Nejdřív zapni jinou zemi, nebo vypni celý sběr přepínačem nahoře.';
    return;
  }
  mutation=true;
  toggle.disabled=true;
  select('edit-country').disabled=true;
  select('scope-form').inert=true;
  try {
    const {cities,keywords,overture}=scope.markets[country];
    renderScope(await api('/api/scope',{revision:scope.revision,country,active,cities,keywords,overture}),country);
    select('country-message').textContent=active.includes(country)?'Země je zařazená do sběru.':'Sběr v této zemi je pozastavený.';
    void refresh();
  } catch(error) {
    select('country-message').textContent=error.message;
    toggle.checked=scope.active.includes(country);
    try { renderScope(await api('/api/scope'),country); } catch { /* Keep the last confirmed settings. */ }
  } finally { mutation=false;toggle.disabled=false;select('edit-country').disabled=false;select('scope-form').inert=false; }
});
select('scope-form').addEventListener('input', event => {
  if (event.target.id === 'edit-country' || !scope) return;
  select('save-scope').disabled = false;
  select('reset-scope').hidden = false;
  select('edit-country').disabled = true;
  select('country-enabled').disabled = true;
  select('scope-message').textContent = 'Neuložené změny';
});
select('reset-scope').addEventListener('click', async () => {
  try { renderScope(await api('/api/scope'), select('edit-country').value); select('scope-message').textContent = ''; }
  catch (error) { select('scope-message').textContent = error.message; }
});
select('scope-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!scope || mutation) return;
  const lines = id => select(id).value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const country = select('edit-country').value;
  const payload = { revision: scope.revision, country,
    active: scope.active,
    cities: lines('scope-cities'), overture: select('scope-overture').checked,
    keywords: Object.fromEntries(categories.map(kind => [kind, lines('term-' + kind)])) };
  mutation = true;
  select('scope-form').inert = true;
  try {
    renderScope(await api('/api/scope', payload), country);
    page = 0;
    select('scope-message').textContent = 'Uloženo. Nový plán platí od další dávky.';
    void refresh();
  } catch (error) { select('scope-message').textContent = error.message; }
  finally { mutation = false; select('scope-form').inert = false; }
});

async function refresh() {
  const version = ++requestVersion;
  const filters = new URLSearchParams({ page, country:select('edit-country').value, query: select('query').value, land: select('land').value, status: select('status').value });
  try {
    const [data, imports, exports, past, config] = await Promise.all([api(`/api/plan?${filters}`), api('/api/imports?page=' + importsPage), api('/api/exports'),
      api('/api/history?before=' + (historyPages.at(-1) || '')), scope ? null : api('/api/scope')]);
    if (version !== requestVersion) return;
    renderPlan(data);
    renderImports(imports, exports);
    renderHistory(past);
    if (config && !scope) renderScope(config);
    if (select('notice').classList.contains('error')) notify('');
  } catch (error) {
    if (version === requestVersion) notify(error.message, true);
  }
}

async function change(path, body, confirmation) {
  if (mutation) return;
  mutation = true;
  try { await api(path, body); await refresh(); notify(confirmation); }
  catch (error) { notify(error.message, true); }
  finally { mutation = false; }
}

const power = select('pause');
const workerState = select('collector-state');
let powerPending = false;
let powerVersion = 0;
const phaseText = {
  working: 'Sběr pracuje', finishing: 'Dokončuje rozpracovanou dávku', paused: 'Vypnuto', unconfirmedStop: 'Proces zatím nepotvrdil zastavení',
  waiting: 'Čeká na další kontrolu plánu', starting: 'Čeká na spuštění',
  offline: 'Proces se nehlásí', error: 'Běh selhal · čeká na opakování',
};
async function refreshPower() {
  const version = ++powerVersion;
  try {
    const data = await api('/api/collector');
    if (version !== powerVersion) return;
    power.setAttribute('aria-checked', String(!data.paused));
    power.querySelector('span').textContent = data.paused ? 'Sběr vypnutý' : 'Sběr zapnutý';
    power.disabled = powerPending;
    workerState.textContent = [phaseText[data.phase], data.last && 'Poslední dávka ' + stamp(data.last)].filter(Boolean).join(' · ');
    if(data.maps)workerState.textContent+=' · Bing Maps: '+amount(data.maps.places)+' firemních karet · '+amount(data.maps.successful)+' dotazů s výsledkem · '+amount(data.maps.errors)+' k opakování';
  } catch {
    if (version !== powerVersion) return;
    workerState.textContent = 'Panel je nedostupný · stav nelze ověřit';
    power.disabled = true;
  }
}
power.addEventListener('click', async () => {
  if (powerPending) return;
  powerPending = true;
  ++powerVersion;
  power.disabled = true;
  const paused = power.getAttribute('aria-checked') === 'true';
  try {
    await api('/api/control', {paused});
    notify('');
  } catch (error) { notify(error.message, true); }
  finally { powerPending = false; await refreshPower(); }
});
void refreshPower();
setInterval(() => { if (!document.hidden && !powerPending) void refreshPower(); }, 4000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !powerPending) void refreshPower(); });
select('kinds').addEventListener('change', (event) => {
  const selected = [...select('kinds').querySelectorAll('input:checked')].map((checkbox) => checkbox.value);
  if (selected.length) void change('/api/control', { kinds: selected }, 'Rozsah sběru uložen.');
  else { event.target.checked = true; notify('Vyber alespoň jeden obor. Pro zastavení použij Pozastavit sběr.', true); }
});
select('municipalities').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const row = button.closest('[data-ags]');
  const action = button.dataset.action;
  const payload = { [action]: action === 'rescan' || button.getAttribute('aria-pressed') !== 'true' };
  const message = action === 'priority' && payload.priority ? 'Obec má přednost při výběru po dokončení rozpracované obce.' : 'Plán obce uložen.';
  void change(`/api/municipalities/${row.dataset.ags}`, payload, message);
});
select('query').addEventListener('input', () => { page = 0; clearTimeout(debounce); debounce = setTimeout(refresh, 180); });
for (const id of ['land', 'status']) select(id).addEventListener('change', () => { page = 0; void refresh(); });
select('previous').addEventListener('click', () => { if (page > 0) page--; void refresh(); });
select('next').addEventListener('click', () => { page++; void refresh(); });
select('imports-back').addEventListener('click', () => { importsPage = Math.max(0, importsPage - 1); void refresh(); });
select('imports-more').addEventListener('click', () => { importsPage++; void refresh(); });
select('history-back').addEventListener('click', () => { if (historyPages.length > 1) historyPages.pop(); void refresh(); });
select('history-more').addEventListener('click', () => { if (historyNext) historyPages.push(historyNext); void refresh(); });
void refresh();
// The whole plan is a heavy read: once a minute is enough, and at once when the tab is shown again.
setInterval(() => { if (!mutation && !document.hidden) void refresh(); }, 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !mutation) void refresh(); });
