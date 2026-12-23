'use strict';

const VERSION = '0.7.0';
const sources = {
  ibkr: {name: 'Interactive Brokers', logo: 'brand-ibkr.png', icon: 'chart-no-axes-combined', category: 'investments'},
  multimoney: {name: 'MultiMoney', logo: 'brand-multimoney.svg', icon: 'sprout', category: 'cash'},
  bac_bank: {name: 'BAC', logo: 'brand-bac.svg', icon: 'landmark', category: 'cash'},
  bac_pension: {name: 'BAC Pensiones', logo: 'brand-bac.svg', icon: 'landmark', category: 'pension'},
  binance: {name: 'Binance', logo: 'brand-binance.svg', icon: 'bitcoin', category: 'investments'},
  espp: {name: 'ESPP', icon: 'briefcase-business', category: 'espp'},
  asociacion: {name: 'Asociaci\u00f3n solidarista', icon: 'building-2', category: 'association'}
};
const categories = {investments: 'Inversiones', cash: 'Ahorro y cuentas', pension: 'Pensiones', association: 'Asociaci\u00f3n', espp: 'ESPP', other: 'Sin clasificar'};
const colors = {investments: '#293e3a', cash: '#6aada3', pension: '#718eb1', association: '#b39458', espp: '#73977a', other: '#b6bec7'};
const availability = {available: 'Disponible', restricted: 'Restringido', conditional: 'Condicionado', mixed: 'Disponibilidad mixta'};
const productNames = {brokerage: 'Inversiones', checking: 'Cuenta bancaria', savings: 'Ahorro', rop: 'ROP', fcl: 'FCL', bank: 'Cuenta bancaria'};
productNames.crypto = 'Criptoactivos';
const select = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
const icon = name => `<i data-lucide="${escapeHTML(name)}"></i>`;
function icons() { if (globalThis.lucide) lucide.createIcons({attrs: {'aria-hidden': 'true'}}); }
function preference(key, fallback) { try { return localStorage.getItem('dex.' + key) ?? fallback; } catch { return fallback; } }
function savePreference(key, value) { try { localStorage.setItem('dex.' + key, String(value)); } catch { showToast('Preferencia temporal en este navegador'); } }
let currency = ['USD', 'CRC', 'TOTAL'].includes(preference('currency', 'TOTAL')) ? preference('currency', 'TOTAL') : 'TOTAL';
let hiddenAmounts = preference('privacy', 'true') === 'true';
let filter = 'all';
let snapshot = null;
let currentDetail = null;
let toastTimer;
let pending = false;
let failedRefresh = false;
let currentView = 'resumen';
let savingAdjustment = false;
let adjustmentRevision = null;
let savingSalary = false;
const selectionNames = {...Object.fromEntries(Object.entries(sources).map(([key, value]) => [key, value.name])),
  'association-personal': 'Asociaci\u00f3n \u00b7 ahorro personal', 'association-employer': 'Asociaci\u00f3n \u00b7 aporte patronal'};
let excludedSources = new Set();
try { const saved = JSON.parse(preference('excluded-sources', '[]')); if (Array.isArray(saved)) excludedSources = new Set(saved.filter(key => Object.hasOwn(selectionNames, key))); } catch {}
let historyPeriod = '30';
let historyMetric = 'worth';
let btcQuote = null;
let marketPending = false;
let marketAttempt = 0;
let automationStatus = null;
let deviceSettingsSaving = false;
let appliedDeviceRevision = preference('settings-revision', '');
let deviceDirty = preference('settings-dirty', '') === 'true';
let deviceRequest = preference('settings-request', '');
let deviceTimer;
let deviceConflict = false;
let deviceGeneration = 0;
let deviceFailed = preference('settings-failed', '') === 'true';
function backupFailed(value) {
  deviceFailed = value;
  savePreference('settings-failed', value);
}
let chartSelection = null;
let chartModel = null;

function selectChartPoint(index, active = true) {
  if (!chartModel || hiddenAmounts) return;
  const {chart, context, image, points, denomination, width, height, scale, color} = chartModel;
  const selected = Math.max(0, Math.min(points.length - 1, index));
  const point = points[selected];
  chartSelection = point.date;
  chartModel.index = selected;
  context.putImageData(image, 0, 0);
  select('#chart-date').textContent = dateLabel(point.date, true);
  select('#chart-value').innerHTML = money(point.value, denomination);
  chart.setAttribute('aria-valuenow', String(selected));
  chart.setAttribute('aria-valuetext', `${dateLabel(point.date, true)}: ${money(point.value, denomination)}`);
  if (!active) return;
  if (chartModel.scrubbed !== selected && chartModel.scrubbed != null && typeof navigator.vibrate === 'function') { try { navigator.vibrate(3); } catch {} }
  chartModel.scrubbed = selected;
  chart.closest('.history-section').classList.add('scrubbing');
  context.save();
  context.setTransform(scale, 0, 0, scale, 0, 0);
  const themeStyle = getComputedStyle(document.documentElement);
  context.fillStyle = themeStyle.getPropertyValue('--chart-mask');
  context.fillRect(point.horizontal, 0, width - point.horizontal, height);
  context.strokeStyle = themeStyle.getPropertyValue('--chart-guide'); context.lineWidth = 1;
  context.beginPath(); context.moveTo(point.horizontal, 4); context.lineTo(point.horizontal, height - 4); context.stroke();
  context.fillStyle = color; context.strokeStyle = themeStyle.getPropertyValue('--bg'); context.lineWidth = 3;
  context.beginPath(); context.arc(Math.min(width - 7, Math.max(7, point.horizontal)), point.vertical, 6, 0, Math.PI * 2); context.fill(); context.stroke();
  context.restore();
  if (currentView === 'resumen' && historyMetric === 'worth' && chartModel.first != null) {
    chartModel.scrubbing = true;
    select('#balance').innerHTML = money(point.value, denomination, true);
    select('#balance-change').innerHTML = changeMarkup(point.value, chartModel.first, denomination);
  }
}
function endScrub() {
  if (!chartModel) return;
  chartModel.scrubbed = null;
  chartModel.chart.closest('.history-section').classList.remove('scrubbing');
  if (chartModel.scrubbing) {
    chartModel.scrubbing = false;
    select('#balance').innerHTML = balanceMarkup;
    select('#balance-change').innerHTML = changeSummary;
  }
  selectChartPoint(chartModel.points.length - 1, false);
}
function changeMarkup(value, base, denomination) {
  const delta = decimal(value) - decimal(base);
  const reference = decimal(base);
  const percent = reference > 0n ? Math.abs(Number(delta * 100000n / reference) / 1000).toFixed(2) : null;
  const period = {30: '1M', 90: '3M', all: I18n.translate('Todo')}[historyPeriod];
  return `<span class="trend${delta < 0n ? ' down' : ''}">${money(decimalString(delta < 0n ? -delta : delta), denomination)}${percent == null ? '' : ` (${percent}%)`}</span><span class="period">${escapeHTML(period)}</span>`;
}
let balanceMarkup = '';
let changeSummary = '';
let lastMousePosition = null;
document.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse') lastMousePosition = {horizontal: event.clientX, vertical: event.clientY};
}, {passive: true});

function chartPointer(event) {
  if (!chartModel || hiddenAmounts || event.isPrimary === false) return;
  if (event.type === 'pointermove' && event.pointerType !== 'mouse' && !event.buttons) return;
  if (event.type === 'pointermove' && event.pointerType === 'mouse'
      && lastMousePosition?.horizontal === event.clientX && lastMousePosition?.vertical === event.clientY) return;
  const bounds = chartModel.chart.getBoundingClientRect();
  const horizontal = (event.clientX - bounds.left) * chartModel.width / bounds.width;
  let nearest = 0;
  chartModel.points.forEach((point, index) => {
    if (Math.abs(point.horizontal - horizontal) < Math.abs(chartModel.points[nearest].horizontal - horizontal)) nearest = index;
  });
  selectChartPoint(nearest);
}

function renderCrypto() {
  const positions = snapshot.accounts.filter(account => account.source === 'binance').flatMap(account => account.positions || []);
  const state = snapshot.crypto || {};
  select('#crypto-status').textContent = I18n.translate(state.state === 'stale' ? 'Sin actualizar' : positions.length ? 'Binance' : 'Pendiente');
  select('#crypto-list').innerHTML = ['BTC', 'USDT', 'USDC'].map(symbol => {
    const position = positions.find(item => item.symbol === symbol);
    const quantity = hiddenAmounts ? '\u2022\u2022\u2022\u2022' : position?.quantity ?? '\u2014';
    const products = hiddenAmounts ? [] : Object.entries(position?.products || {}).filter(([, value]) => decimal(value) > 0n).map(([name]) => ({spot: 'Spot', flexible: 'Earn Flexible', locked: 'Earn Locked', funding: 'Funding'}[name])).filter(Boolean);
    return `<button class="crypto-row" data-crypto="${symbol}"><span class="coin-mark ${symbol.toLowerCase()}" aria-hidden="true">${symbol === 'BTC' ? '\u20bf' : '$'}</span><span class="crypto-identity"><strong data-no-translate>${symbol}</strong><small data-no-translate>${escapeHTML(quantity)}${position ? ' ' + symbol : ''}</small>${products.length ? `<small>${escapeHTML(products.join(' + '))}</small>` : ''}</span><span class="crypto-value sensitive">${position ? money(position.market_value, 'USD') : '\u2014'}<small>${I18n.translate(position ? 'Valor USD' : 'Pendiente de captura')}</small></span>${icon('chevron-right')}</button>`;
  }).join('');
  select('#crypto-note').textContent = state.captured_at ? `${I18n.translate(state.state === 'stale' ? 'Ultima captura valida' : 'Captura')} \u00b7 ${new Intl.DateTimeFormat(I18n.locale, {dateStyle: 'medium', timeStyle: 'short'}).format(new Date(state.captured_at))}` : I18n.translate('Pendiente de captura');
  if (!state.funding_included) select('#crypto-note').textContent += ' \u00b7 ' + I18n.translate('Funding pendiente de captura.');
}

function renderMarket() {
  const age = btcQuote?.received_at ? Date.now() / 1000 - btcQuote.received_at : Infinity;
  const valid = btcQuote?.price != null && age >= 0 && age <= 900;
  select('#btc-price').innerHTML = valid ? money(btcQuote.price, 'USD') : '\u2014';
  select('#btc-price-note').textContent = valid ? `${btcQuote.state === 'stale' || age > 120 ? I18n.translate('Precio desactualizado') : I18n.translate('Consultado')} \u00b7 ${new Intl.DateTimeFormat(I18n.locale, {hour: '2-digit', minute: '2-digit'}).format(new Date(btcQuote.received_at * 1000))}` : I18n.translate('Precio no disponible');
}
async function loadMarket() {
  renderMarket();
  if (Portal.enabled && !Portal.connected) return;
  if (document.hidden || currentView !== 'rendimiento' || marketPending || Date.now() - marketAttempt < 60000) return;
  marketPending = true; marketAttempt = Date.now();
  try {
    const response = await fetch(Portal.enabled ? 'https://api.coinbase.com/v2/prices/BTC-USD/spot' : '/api/market/btc', {headers: Portal.enabled ? {} : {'X-DEX-Client': 'pwa'}, credentials: Portal.enabled ? 'omit' : 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('Unavailable');
    const payload = await response.json();
    const result = Portal.enabled ? {state: 'current', base: payload.data?.base, currency: payload.data?.currency, price: payload.data?.amount, received_at: Date.now() / 1000} : payload;
    if (result.price != null && (result.base !== 'BTC' || result.currency !== 'USD' || decimal(result.price) <= 0n || !Number.isFinite(result.received_at))) throw new Error('Invalid price');
    btcQuote = result;
  } catch { if (btcQuote) btcQuote = {...btcQuote, state: 'stale'}; }
  finally { marketPending = false; renderMarket(); }
}
function renderAutomation() {
  if (Portal.enabled) {
    const text = (spanish, english) => I18n.language === 'en' ? english : spanish;
    const format = value => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat(I18n.locale, {dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Costa_Rica'}).format(new Date(value)) : text('No disponible', 'Unavailable');
    const stale = value => !Number.isFinite(Date.parse(value)) || Date.now() - Date.parse(value) > 36 * 3600000 || Date.parse(value) - Date.now() > 300000;
    const crypto = snapshot?.crypto || {};
    const publication = snapshot?.published_at;
    const statements = snapshot?.expenses?.statements || [];
    const latest = statements.map(statement => statement.end).sort().at(-1);
    const withheld = snapshot?.expenses?.withheld_months || [];
    select('#automation-state').textContent = text('Horarios previstos: 06:23 y 12:23 Costa Rica. La publicaci\u00f3n recibida no confirma intentos posteriores.', 'Scheduled: 06:23 and 12:23 Costa Rica. The received publication does not confirm later attempts.');
    select('#automation-jobs').innerHTML = `<div class="sync-summary">${line(text('Publicaci\u00f3n recibida', 'Received publication'), escapeHTML(format(publication)))}${stale(publication) ? `<p class="subtle">${text('Sin publicaci\u00f3n reciente', 'No recent publication')}</p>` : ''}${line(text('Captura Binance', 'Binance capture'), escapeHTML(format(crypto.captured_at)))}${stale(crypto.captured_at) ? `<p class="subtle">${text('Sin captura reciente de Binance', 'No recent Binance capture')}</p>` : ''}${line(text('Valoraci\u00f3n cripto', 'Crypto valuation'), escapeHTML(format(crypto.priced_at)))}${line(text('\u00daltimo corte recibido', 'Latest received statement'), latest ? escapeHTML(dateLabel(latest, true)) : text('Pendiente', 'Pending'))}${withheld.length ? line(text('Meses pendientes de cobertura', 'Months awaiting coverage'), withheld.map(key => escapeHTML(new Intl.DateTimeFormat(I18n.locale, {month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(key + '-01T12:00:00Z')))).join(', ')) : ''}<a class="text-action" href="https://github.com/miguelr1881/dex/actions/workflows/pipeline.yml" target="_blank" rel="noopener noreferrer">${text('Ver ejecuciones', 'View workflow runs')}</a></div>`;
    return;
  }
  const jobs = automationStatus?.jobs || {};
  select('#automation-state').textContent = !automationStatus ? 'Estado no disponible' : !automationStatus.enabled ? 'Actualizaci\u00f3n autom\u00e1tica desactivada' : Object.values(jobs).some(job => job.state === 'failed') ? 'Actualizaci\u00f3n con errores' : 'Actualizaci\u00f3n autom\u00e1tica local';
  const names = {bank: 'Gmail', ibkr: 'IBKR', summary: 'Resumen', history: 'Historial', backup: 'Respaldo', sheets: 'Sheets'};
  const states = {running: 'En curso', succeeded: 'Actualizado', failed: 'Error', pending: 'Pendiente'};
  select('#automation-jobs').innerHTML = Object.entries(jobs).map(([name, job]) => line(names[name] || name, `${escapeHTML(I18n.translate(states[job.state] || 'Pendiente'))}${job.last_success ? `<small class="subtle"> \u00b7 ${escapeHTML(new Intl.DateTimeFormat(I18n.locale, {dateStyle: 'short', timeStyle: 'short'}).format(new Date(job.last_success * 1000)))}</small>` : ''}`)).join('');
}
async function loadAutomation() {
  if (Portal.enabled) { renderAutomation(); return; }
  if (document.hidden || currentView !== 'ajustes') return;
  try {
    const response = await fetch('/api/automation', {headers: {'X-DEX-Client': 'pwa'}, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error('Unavailable');
    automationStatus = await response.json();
  } catch { automationStatus = null; }
  renderAutomation();
}

function positionProfit(accounts) {
  const positions = accounts.filter(account => account.source === 'ibkr').flatMap(account => account.positions || []);
  return positions.length && positions.every(position => position.currency === 'USD' && position.unrealized_pnl != null)
    ? decimalString(positions.reduce((sum, position) => sum + decimal(position.unrealized_pnl), 0n)) : null;
}
function renderHistory() {
  endScrub();
  chartModel = null;
  all('[data-period]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.period === historyPeriod)));
  const history = snapshot.history || {state: 'not_recording', points: []};
  const lastDate = history.points.at(-1)?.date;
  const cutoff = lastDate ? Date.parse(lastDate + 'T12:00:00Z') - Number(historyPeriod) * 86400000 : 0;
  const points = history.points.filter(point => historyPeriod === 'all' || Date.parse(point.date + 'T12:00:00Z') >= cutoff).map(point => ({date: point.date,
    value: ['btc', 'usdt', 'usdc'].includes(historyMetric) ? point.crypto_values_usd?.[historyMetric.toUpperCase()] ?? null : historyMetric === 'stocks' ? point.stock_unrealized_usd ?? null : currency === 'TOTAL' ? selectedTotal(point.total_usd).net : point.adjusted_totals[currency] ?? null}));
  const known = points.filter(point => point.value != null);
  const denomination = historyMetric !== 'worth' || currency === 'TOTAL' ? 'USD' : currency;
  const falling = known.length > 1 && decimal(known.at(-1).value) < decimal(known[0].value);
  select('.history-section').style.setProperty('--trend', falling ? 'var(--down)' : 'var(--up)');
  if (historyMetric === 'worth') {
    select('#balance-change').style.setProperty('--trend', falling ? 'var(--down)' : 'var(--up)');
    changeSummary = hiddenAmounts || known.length < 2 ? '' : changeMarkup(known.at(-1).value, known[0].value, denomination);
    select('#balance-change').innerHTML = changeSummary;
  }
  const chart = select('#history-chart');
  chart.hidden = hiddenAmounts || !known.length;
  select('#chart-readout').hidden = chart.hidden;
  select('#chart-range').hidden = chart.hidden;
  const rangeDates = new Intl.DateTimeFormat(I18n.locale, {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
  select('#chart-range').innerHTML = chart.hidden ? '' : [points[0].date, points.at(-1).date].map(date => `<time datetime="${escapeHTML(date)}">${escapeHTML(rangeDates.format(new Date(date + 'T12:00:00Z')))}</time>`).join('');
  select('#chart-date').textContent = '';
  select('#chart-value').textContent = '';
  chart.removeAttribute('aria-valuetext');
  select('#history-observations').hidden = hiddenAmounts || !known.length;
  select('#history-summary').innerHTML = known.length ? money(known.at(-1).value, denomination) : '\u2014';
  const delta = known.length > 1 ? decimalString(decimal(known.at(-1).value) - decimal(known[0].value)) : null;
  const metricNote = historyMetric === 'stocks' ? I18n.translate('Ganancia de posiciones abiertas.') : historyMetric !== 'worth' ? I18n.translate('Valor de la posicion, no rentabilidad.') : '';
  select('#history-note').innerHTML = hiddenAmounts ? 'Importes ocultos.' : history.state === 'unavailable' ? 'Historial no disponible.' : !known.length ? 'Sin datos en este periodo.' : historyMetric === 'worth' ? (known.length < 2 ? I18n.translate(`Historial desde el ${escapeHTML(dateLabel(known[0].date))}.`) : '') : `${delta != null ? `${I18n.language === 'en' ? 'Change' : 'Cambio'} ${money(delta, denomination)}` : I18n.translate(`Historial desde el ${escapeHTML(dateLabel(known[0].date))}.`)} ${metricNote}`;
  select('#history-summary').hidden = true;
  select('#history-heading').textContent = historyMetric === 'worth' ? I18n.translate('Evoluci\u00f3n') : historyMetric === 'stocks' ? I18n.translate('Evoluci\u00f3n de ganancias') : `${historyMetric.toUpperCase()} \u00b7 ${I18n.translate('Valor USD')}`;
  select('#history-rows').innerHTML = hiddenAmounts ? '' : points.slice().reverse().map(point => line(dateLabel(point.date, true), point.value == null ? 'Sin dato' : money(point.value, denomination))).join('');
  chart.setAttribute('aria-label', hiddenAmounts ? I18n.translate('Importes ocultos') : `${I18n.translate('Observaciones')} ${historyMetric.toUpperCase()} (${denomination})`);
  chart.setAttribute('aria-valuemin', '0');
  chart.setAttribute('aria-valuemax', String(Math.max(0, known.length - 1)));
  const context = chart.getContext('2d');
  context.clearRect(0, 0, chart.width, chart.height);
  if (chart.hidden) return;
  const width = Math.max(240, chart.clientWidth);
  const height = 200;
  const scale = Math.min(devicePixelRatio || 1, 3);
  chart.width = Math.round(width * scale); chart.height = Math.round(height * scale);
  context.scale(scale, scale);
  const amounts = known.map(point => decimal(point.value));
  const minimum = amounts.reduce((first, second) => first < second ? first : second);
  const maximum = amounts.reduce((first, second) => first > second ? first : second);
  const range = maximum - minimum;
  const start = Date.parse(points[0].date + 'T12:00:00Z');
  const end = Date.parse(points.at(-1).date + 'T12:00:00Z');
  const inset = 18;
  const horizontal = point => end === start ? width / 2 : inset + (Date.parse(point.date + 'T12:00:00Z') - start) / (end - start) * (width - inset * 2);
  const vertical = point => range === 0n ? height / 2 : 20 + (1 - Number((decimal(point.value) - minimum) * 10000n / range) / 10000) * (height - 40);
  const themeStyle = getComputedStyle(document.documentElement);
  const color = themeStyle.getPropertyValue(falling ? '--down' : '--up').trim();
  if (known.length > 1) {
    context.save(); context.setLineDash([1.5, 5]); context.lineCap = 'round'; context.strokeStyle = themeStyle.getPropertyValue('--chart-guide'); context.lineWidth = 1.5;
    const level = vertical(known[0]);
    context.beginPath(); context.moveTo(0, level); context.lineTo(width, level); context.stroke(); context.restore();
  }
  context.strokeStyle = color; context.lineWidth = 2.4; context.lineJoin = 'round'; context.lineCap = 'round';
  context.beginPath();
  let previous = null;
  let run = 0;
  const isolated = [];
  points.forEach(point => {
    if (point.value == null) { if (run === 1) isolated.push(previous); previous = null; run = 0; return; }
    const position = {horizontal: horizontal(point), vertical: vertical(point)};
    if (previous) { context.lineTo(position.horizontal, position.vertical); run += 1; }
    else { if (run === 1) isolated.push(previous); context.moveTo(position.horizontal, position.vertical); run = 1; }
    previous = position;
  });
  if (run === 1) isolated.push(previous);
  context.stroke();
  context.fillStyle = color;
  isolated.forEach(position => { context.beginPath(); context.arc(position.horizontal, position.vertical, 3, 0, Math.PI * 2); context.fill(); });
  const last = known.at(-1);
  context.globalAlpha = .22; context.beginPath(); context.arc(horizontal(last), vertical(last), 9, 0, Math.PI * 2); context.fill();
  context.globalAlpha = 1; context.beginPath(); context.arc(horizontal(last), vertical(last), 4, 0, Math.PI * 2); context.fill();
  context.fillStyle = themeStyle.getPropertyValue('--tint').trim();
  chartModel = {chart, context, width, height, scale, denomination, color, first: historyMetric === 'worth' && known.length > 1 ? known[0].value : null,
    image: context.getImageData(0, 0, chart.width, chart.height),
    points: known.map(point => ({...point, horizontal: horizontal(point), vertical: vertical(point)}))};
  const selected = known.findIndex(point => point.date === chartSelection);
  selectChartPoint(selected < 0 ? known.length - 1 : selected, document.activeElement === chart);
}
function renderPerformance() {
  renderCrypto();
  const accounts = snapshot.accounts.filter(account => account.source === 'ibkr');
  const positions = accounts.flatMap(account => (account.positions || []).map(position => ({...position, date: position.as_of || account.as_of})));
  accounts.forEach(account => positions.push({symbol: 'CASH', cash: true, currency: account.currency,
    market_value: account.components?.cash ?? null, date: account.as_of}));
  const sort = select('#performance-sort').value;
  positions.sort((first, second) => {
    if (first[sort] == null) return second[sort] == null ? String(first.symbol).localeCompare(String(second.symbol)) : 1;
    if (second[sort] == null) return -1;
    const difference = decimal(second[sort]) - decimal(first[sort]);
    return difference > 0n ? 1 : difference < 0n ? -1 : String(first.symbol).localeCompare(String(second.symbol));
  });
  const valueField = sort === 'mark_price' ? 'mark_price' : 'market_value';
  select('#performance-column').textContent = valueField === 'mark_price' ? 'Precio USD' : 'Valor USD';
  const known = positions.filter(position => position.currency === 'USD' && position.unrealized_pnl != null);
  const total = positionProfit(accounts);
  select('#performance-total').innerHTML = total == null ? '\u2014' : money(total, 'USD');
  select('#performance-total').className = 'history-summary' + (!hiddenAmounts && total != null ? decimal(total) < 0n ? ' loss' : ' gain' : '');
  select('#performance-list').innerHTML = positions.map(position => {
    const valid = position.currency === 'USD' && position.unrealized_pnl != null;
    const amount = valid ? decimal(position.unrealized_pnl) : 0n;
    const basis = position.cost_basis != null ? decimal(position.cost_basis) : 0n;
    const percent = valid && basis > 0n && !hiddenAmounts ? `${(Number(amount * 10000n / basis) / 100).toFixed(2)}%` : '';
    const value = position.cash ? position.market_value : position[valueField];
    return `<div class="pnl-row"${position.cash ? ' data-cash="true"' : ''}><strong>${escapeHTML(position.symbol)}</strong><span>${value == null ? '\u2014' : money(value, position.currency || 'USD')}${position.cash ? `<small>Saldo ${escapeHTML(position.currency)}</small>` : ''}</span><span class="${!hiddenAmounts && valid ? amount < 0n ? 'loss' : 'gain' : ''}">${valid ? money(position.unrealized_pnl, 'USD') : '\u2014'}<small>${position.cash ? 'No aplica' : percent}</small></span></div>`;
  }).join('');
  const dates = [...new Set(accounts.map(account => account.as_of))].sort();
  all('#performance-list strong').forEach(node => node.setAttribute('data-no-translate', ''));
  select('#performance-note').textContent = known.length ? `Informe del ${dates.map(date => dateLabel(date, true)).join(' / ')}` : 'Ganancias pendientes en el informe.';
}

function totalParts(total) {
  return total.items.flatMap(item => item.parts?.length ? item.parts.map(part => ({...item, ...part, id: part.key, parts: undefined})) : [{...item, key: item.source}]);
}
function selectedTotal(total = snapshot.total_usd) {
  const parts = totalParts(total);
  const items = parts.filter(item => !excludedSources.has(item.key));
  const valid = ['current', 'stale'].includes(total.fx?.state) && !items.some(item => item.usd_value == null) && !['unsupported_currency', 'fx_unavailable'].includes(total.state);
  const sum = rows => decimalString(rows.reduce((amount, item) => amount + decimal(item.usd_value), 0n));
  const gross = valid ? sum(items) : null;
  return {...total, items, gross, net: valid ? decimalString(decimal(gross) - decimal(total.deductions || '0')) : null,
    available_before_deductions: valid ? sum(items.filter(item => item.availability === 'available')) : null,
    excludedCount: new Set(parts.filter(item => excludedSources.has(item.key)).map(item => item.key)).size};
}
function renderComposition() {
  select('#detail-eyebrow').textContent = I18n.translate('Todo USD').toUpperCase();
  const keys = [...new Set(totalParts(snapshot.total_usd).map(item => item.key))];
  select('#detail-content').innerHTML = `<h2 id="detail-title">Incluir en mi patrimonio</h2><div>${keys.map(key => `<label class="setting-row"><span class="setting-label">${escapeHTML(selectionNames[key] || key)}</span><input type="checkbox" class="switch" role="switch" data-include="${escapeHTML(key)}" ${excludedSources.has(key) ? '' : 'checked'}></label>`).join('')}</div><p class="detail-callout">Los saldos originales se conservan. Las restas personales siguen descont\u00e1ndose del total seleccionado.</p>`;
  all('[data-include]').forEach(input => input.addEventListener('change', () => {
    if (input.checked) excludedSources.delete(input.dataset.include); else excludedSources.add(input.dataset.include);
    savePreference('excluded-sources', JSON.stringify([...excludedSources]));
    markDeviceChange();
    renderSummary(); renderPayroll(); renderHistory(); icons();
  }));
}

function decimal(value) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match || match[2].length > 40 || (match[3] || '').length > 20) throw new Error('Invalid amount');
  const units = BigInt(match[2]) * 10n ** 20n + BigInt((match[3] || '').padEnd(20, '0'));
  return match[1] ? -units : units;
}
function decimalString(units) {
  const sign = units < 0n ? '-' : '';
  const absolute = units < 0n ? -units : units;
  return `${sign}${absolute / 10n ** 20n}.${String(absolute % 10n ** 20n).padStart(20, '0')}`;
}
function money(value, denomination = currency, split = false) {
  if (hiddenAmounts) return '<span class="masked" aria-label="Importe oculto">&bull;&bull;&bull;&bull;&bull;&bull;</span>';
  const units = decimal(value);
  const absolute = units < 0n ? -units : units;
  const cents = (absolute + 5n * 10n ** 17n) / 10n ** 18n;
  const whole = new Intl.NumberFormat('en-US').format(cents / 100n);
  const fraction = String(cents % 100n).padStart(2, '0');
  return `${units < 0n && cents > 0n ? '\u2212' : ''}${denomination === 'CRC' ? '\u20a1' : '$'}${whole}${split ? '<span class="money-frac">' : ''}.${fraction}${split ? '</span>' : ''}`;
}
function dateLabel(value, full = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return 'Fecha pendiente';
  return new Intl.DateTimeFormat(I18n.locale, {day: 'numeric', month: full ? 'long' : 'short', ...(full ? {year: 'numeric'} : {}), timeZone: 'UTC'}).format(new Date(value + 'T12:00:00Z'));
}
function product(account) {
  const raw = String(account.product || '').toLowerCase();
  if (raw.includes('rop')) return 'ROP';
  if (raw.includes('fcl')) return 'FCL';
  return productNames[raw] || (account.source === 'bac_pension' ? 'Pensi\u00f3n' : account.source === 'multimoney' ? 'Ahorro' : account.source === 'ibkr' ? 'Inversiones' : 'Cuenta bancaria');
}
function accountTitle(account) {
  if (account.display_name) return I18n.translate(account.display_name);
  if (account.source === 'bac_pension') return product(account);
  if (account.source === 'multimoney') return I18n.translate(`Ahorro ${account.currency}`);
  if (account.source === 'ibkr') return 'Interactive Brokers';
  return `${product(account)} ${account.currency}`;
}
function entity(source) { return sources[source] || {name: 'Otra cuenta', icon: 'wallet', category: 'other'}; }
function entityIcon(source) {
  const data = entity(source);
  return `<span class="entity-icon ${escapeHTML(source)}${data.logo ? ' official-logo' : ''}">${data.logo ? `<img src="./${data.logo}" width="34" height="34" alt="${escapeHTML(data.name)}" draggable="false">` : icon(data.icon)}</span>`;
}
function accountFace(account, detail = false) {
  const title = escapeHTML(accountTitle(account));
  return `${entityIcon(account.source)}<span class="account-info">${detail ? `<h2 id="detail-title" class="account-name">${title}</h2>` : `<span class="account-name">${title}</span>`}<span class="account-sub">${escapeHTML(account.source === 'ibkr' ? 'Acciones y efectivo' : entity(account.source).name)}</span></span><span class="account-amount sensitive">${money(account.balance, account.currency)}</span>`;
}
function accountRow(account) {
  return `<button class="account-row" data-account="${escapeHTML(account.id)}" data-source="${escapeHTML(account.source)}" aria-label="Abrir ${escapeHTML(entity(account.source).name)} ${escapeHTML(accountTitle(account))}">
    ${accountFace(account)}
  </button>`;
}
let toastToken = 0;
function showToast(message) {
  clearTimeout(toastTimer);
  const toast = select('#toast');
  const token = ++toastToken;
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    const hide = () => { if (token === toastToken) toast.hidden = true; };
    if (DexNative.reduced()) { hide(); return; }
    toast.animate([{opacity: 1, transform: 'translate(-50%, 0)'}, {opacity: 0, transform: 'translate(-50%, -18px) scale(.94)'}], {duration: 260, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards'})
      .finished.then(animation => { hide(); animation.cancel(); }, hide);
  }, 2800);
}
function setNotice() {
  const notice = select('#banner');
  const offline = !navigator.onLine;
  notice.classList.toggle('error', failedRefresh);
  notice.dataset.state = failedRefresh ? 'error' : offline ? 'offline' : snapshot?.demo ? 'demo' : '';
  notice.hidden = !snapshot?.demo && !failedRefresh && !offline;
  notice.textContent = failedRefresh ? (snapshot ? 'No se pudo actualizar. Se conserva la vista anterior.' : 'Resumen no disponible. Comprueba el servidor local y vuelve a actualizar.') : offline ? 'Sin conexi\u00f3n. No hay actualizaciones disponibles.' : 'Demostraci\u00f3n \u00b7 Datos de ejemplo, no tus saldos.';
  if (snapshot?.expenses?.preview && !failedRefresh && !offline) {
    notice.hidden = false;
    notice.dataset.state = 'preview';
    notice.textContent = I18n.language === 'en' ? 'Local preview \u00b7 Not imported' : 'Vista previa local \u00b7 Sin importar';
  }
  if (Portal.enabled && failedRefresh) notice.textContent = 'No se pudo actualizar el resumen. Se conserva la vista anterior si est\u00e1 disponible.';
  if (Portal.enabled && Portal.persistent && Portal.cached && !failedRefresh) {
    notice.hidden = false;
    notice.dataset.state = 'cached';
    notice.textContent = '\u00daltima copia guardada. No se pudo comprobar una publicaci\u00f3n m\u00e1s reciente.';
  }
}
const allocationColors = {BAC:'#a6192e', MultiMoney:'#abd100', ROP:'#d4314c', FCL:'#822038',
  INTC:'#337ed0', BTC:'#d89a32', USDT:'#219c9a', VOO:'#cb557b', QQQM:'#7761ba',
  ESPP:'#9d5ba9', Asociacion:'#3299b0', Otros:'#777e85'};
let allocationModel = [];
let allocationSelected = null;
let allocationExpanded = false;
let allocationAccounts = [];
const otherColors = ['#858b93', '#b28c58', '#309e94', '#c15a7d', '#7b6bbe', '#c2a13f'];

function allocationColor(name) {
  return allocationColors[name] || otherColors[Math.max(0, allocationModel.findIndex(item => item.name === name)) % otherColors.length];
}

function distributionEntries(accounts) {
  const groups = new Map();
  const add = (name, value, label) => {
    if (value === 0n) return;
    if (!groups.has(name)) groups.set(name, {name, value:0n, components:[]});
    const group = groups.get(name);
    group.value += value;
    group.components.push({label, value});
  };
  accounts.forEach(item => {
    const amount = decimal(item.balance);
    const account = snapshot.accounts.find(row => row.id === item.id) || item;
    if (['ibkr', 'binance'].includes(item.source) && account.currency === 'USD') {
      let positions = 0n;
      (account.positions || []).forEach(position => {
        if (position.currency !== 'USD') return;
        const value = decimal(position.market_value);
        const symbol = position.symbol;
        positions += value;
        add(['INTC','BTC','USDT','VOO','QQQM'].includes(symbol) ? symbol : 'Otros', value, symbol);
      });
      add('Otros', amount - positions, item.source === 'ibkr' ? 'IBKR CASH / ajustes' : 'Binance');
    } else {
      const name = item.source === 'bac_bank' ? 'BAC' : item.source === 'multimoney' ? 'MultiMoney'
        : item.source === 'bac_pension' ? (['ROP','FCL'].includes(product(account)) ? product(account) : 'Otros')
        : item.source === 'espp' ? 'ESPP' : item.source === 'asociacion' ? 'Asociacion' : 'Otros';
      add(name, amount, item.key === 'association-personal' || item.key === 'association-employer'
        ? selectionNames[item.key] : accountTitle(account));
    }
  });
  return [...groups.values()].sort((first, second) => first.value > second.value ? -1 : first.value < second.value ? 1 : first.name.localeCompare(second.name));
}
function allocationLabel(name) {
  return I18n.translate(name === 'Asociacion' ? 'Asociaci\u00f3n' : name === 'Otros' ? 'Otros' : name);
}
function allocationPercent(value, total) {
  const tenths = Number(value * 1000n / total) / 10;
  return tenths < 0.1 ? '&lt;0.1%' : `${tenths.toFixed(1)}%`;
}
function selectAllocation(name) {
  allocationSelected = name;
  const selected = allocationModel.find(item => item.name === name);
  const total = allocationModel.filter(item => item.value > 0n).reduce((sum,item) => sum + item.value, 0n);
  select('.donut-center').innerHTML = selected ? `<span class="allocation-focus-name">${escapeHTML(allocationLabel(name))}</span><strong>${hiddenAmounts ? '\u2022\u2022' : allocationPercent(selected.value,total)}</strong><span class="allocation-focus-value">${money(decimalString(selected.value), currency === 'TOTAL' ? 'USD' : currency)}</span>` : `<span class="allocation-focus-name">${I18n.translate('Distribuci\u00f3n')}</span>${icon('chart-pie')}`;
  all('[data-allocation]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.allocation === name)));
  if (selected && total > 0n) {
    const entries = allocationModel.filter(item => item.value > 0n);
    const preceding = entries.slice(0, entries.indexOf(selected)).reduce((sum, item) => sum + item.value, 0n);
    const angle = 90 - Number((preceding * 2n + selected.value) * 180000n / total) / 1000;
    select('.donut').style.transform = `rotate(${angle}deg)`;
    select('.donut-center').style.transform = `rotate(${-angle}deg)`;
  }
}
function renderDistribution(accounts) {
  allocationAccounts = accounts;
  allocationModel = distributionEntries(accounts);
  const other = allocationModel.find(item => item.name === 'Otros');
  let signedComponents = [];
  if (allocationExpanded && other) {
    const components = new Map();
    other.components.forEach(component => components.set(component.label, (components.get(component.label) || 0n) + component.value));
    if ([...components.values()].every(value => value >= 0n)) {
      allocationModel = allocationModel.filter(item => item !== other).concat([...components].filter(([, value]) => value > 0n)
        .map(([name, value]) => ({name, value, components: [{label: name, value}]})));
    } else signedComponents = [...components].filter(([, value]) => (value < 0n ? -value : value) >= 5n * 10n ** 17n);
  }
  const entries = allocationModel.filter(item => item.value > 0n);
  const total = entries.reduce((sum, item) => sum + item.value, 0n);
  let cursor = 0;
  const stops = entries.map((item,index) => {
    const end = index === entries.length-1 ? 100 : cursor + Number(item.value * 100000n / total)/1000;
    const segment = `${allocationColor(item.name)} ${cursor}% ${end}%`;
    cursor = end;
    return segment;
  });
  select('.donut').style.background = !hiddenAmounts && entries.length ? `conic-gradient(from -90deg, ${stops.join(',')})` : 'var(--elevated-2)';
  select('#distribution-currency').textContent = currency === 'TOTAL' ? 'USD' : currency;
  select('#allocation-chart').setAttribute('aria-label', I18n.translate(hiddenAmounts ? 'Importes ocultos' : 'Distribuci\u00f3n de saldos positivos antes de restas'));
  select('#allocation-legend').innerHTML = entries.length ? entries.map(item => `<button class="allocation-item" data-allocation="${escapeHTML(item.name)}" aria-pressed="false"><span class="legend-dot"></span><span class="allocation-item-name">${escapeHTML(allocationLabel(item.name))}</span><strong>${hiddenAmounts ? '&bull;&bull;' : allocationPercent(item.value,total)}</strong></button>`).join('') : '<p class="subtle">Sin saldos positivos registrados.</p>';
  all('#allocation-legend .legend-dot').forEach((dot,index) => {dot.style.background = allocationColor(entries[index].name);});
  const toggle = select('#allocation-toggle');
  toggle.hidden = !other;
  toggle.setAttribute('aria-expanded', String(allocationExpanded));
  toggle.innerHTML = `${icon(allocationExpanded ? 'minus' : 'plus')}<span>${I18n.translate(allocationExpanded ? 'Agrupar otros' : 'Desglosar otros')}</span>`;
  select('#allocation-components')?.remove();
  if (signedComponents.length) toggle.insertAdjacentHTML('beforebegin', `<div id="allocation-components" class="allocation-components">${signedComponents.map(([name, value]) => `<div class="allocation-component"><span data-no-translate>${escapeHTML(name)}</span><strong>${money(decimalString(value), currency === 'TOTAL' ? 'USD' : currency)}</strong></div>`).join('')}</div>`);
  all('[data-allocation]').forEach(button => button.addEventListener('click', () => {
    selectAllocation(button.dataset.allocation);
  }));
  selectAllocation(entries.some(item => item.name === allocationSelected) ? allocationSelected : entries[0]?.name);
  icons();
}
function wealthSummaryText() {
  if (!snapshot || hiddenAmounts) return '';
  const english = I18n.locale.startsWith('en');
  const label = (spanish, translated) => english ? translated : spanish;
  const amount = (value, unit) => value == null ? label('No disponible', 'Unavailable') : `${money(value, unit)} ${unit}`;
  const date = value => /^\d{4}-\d{2}-\d{2}(?:T[0-9:.+-]+Z?)?$/.test(value || '') ? value : label('Fecha pendiente', 'Date unavailable');
  const combined = currency === 'TOTAL';
  const unit = combined ? 'USD' : currency;
  const total = selectedTotal();
  const accounts = snapshot.accounts.filter(account => combined ? !excludedSources.has(account.source) : account.currency === currency);
  const lines = [label('DEX | Resumen patrimonial', 'DEX | Net worth summary'),
    `${label('Publicado', 'Published')}: ${date(snapshot.published_at)}`,
    `${label('Vista', 'View')}: ${combined ? label('Todo USD, fuentes seleccionadas', 'All USD, selected sources') : unit}`,
    `${label('Antes de restas', 'Before deductions')}: ${amount(combined ? total.gross : snapshot.totals[unit], unit)}`,
    `${label('Restas personales', 'Personal deductions')}: ${amount(combined ? total.deductions : snapshot.deductions_by_currency[unit] || '0', unit)}`,
    `${label('Patrimonio neto', 'Net worth')}: ${amount(combined ? total.net : snapshot.adjusted_totals[unit], unit)}`, ''];
  if (combined) {
    lines.push(`${label('Cambio de referencia (CRC por USD)', 'Reference exchange rate (CRC per USD)')}: ${total.fx?.crc_per_usd == null ? label('No disponible', 'Unavailable') : decimalString(decimal(total.fx.crc_per_usd)).replace(/0+$/, '').replace(/\.$/, '')}; ${date(total.fx?.updated_at)}`);
    if (total.fx?.state !== 'current') lines.push(label('Cambio no vigente: el total puede estar desactualizado o no disponible.', 'Exchange rate not current: the total may be stale or unavailable.'));
    const excluded = Object.keys(selectionNames).filter(key => excludedSources.has(key));
    if (excluded.length) lines.push(`${label('Fuentes excluidas', 'Excluded sources')}: ${excluded.map(key => I18n.translate(selectionNames[key])).join(', ')}`);
  }
  lines.push('', label('Saldos originales por cuenta (antes de restas)', 'Original account balances (before deductions)'));
  for (const account of accounts) {
    lines.push(`- ${entity(account.source).name} / ${I18n.translate(product(account))}: ${amount(account.balance, account.currency)}; ${label('corte', 'as of')} ${date(account.as_of)}; ${I18n.translate(availability[account.availability] || 'Disponibilidad no confirmada')}`);
    if (['ibkr', 'binance'].includes(account.source)) {
      lines.push(`  ${label('Desglose ya incluido en el saldo; no sumar de nuevo', 'Breakdown already included in the balance; do not add again')}:`);
      if (account.source === 'ibkr' && account.components?.cash != null) lines.push(`  CASH: ${amount(account.components.cash, account.currency)}`);
      for (const position of account.positions || []) {
        const symbol = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,23}$/.test(position.symbol || '') ? position.symbol : label('Posici\u00f3n', 'Position');
        lines.push(`  ${symbol}: ${amount(position.market_value, position.currency || account.currency)}`);
      }
    }
  }
  if (combined) {
    const projections = total.items.filter(item => item.kind === 'projection');
    if (projections.length) lines.push('', label('Estimaciones ya incluidas en el total', 'Estimates already included in the total'));
    for (const item of projections) lines.push(`- ${I18n.translate(selectionNames[item.key] || entity(item.source).name)}: ${amount(item.amount, item.currency)} (${amount(item.usd_value, 'USD')}); ${date(item.as_of)}; ${I18n.translate(availability[item.availability] || 'Disponibilidad no confirmada')}`);
  } else lines.push('', label('Esta vista no incluye las estimaciones de asociaci\u00f3n y ESPP del total consolidado.', 'This view excludes the association and ESPP estimates from the consolidated total.'));
  const missing = (snapshot.total_usd?.missing_sources || []).filter(source => !combined || !excludedSources.has(source));
  if (missing.length) lines.push(`${label('Fuentes pendientes', 'Missing sources')}: ${missing.map(source => entity(source).name).join(', ')}`);
  if (accounts.some(account => account.source === 'binance')) {
    lines.push(`${label('Captura cripto', 'Crypto capture')}: ${date(snapshot.crypto?.captured_at)}; ${label('Cotizaciones', 'Prices')}: ${date(snapshot.crypto?.priced_at)}`);
    if (snapshot.crypto?.state !== 'current') lines.push(label('Cripto: captura o cotizaci\u00f3n no vigente.', 'Crypto: capture or price not current.'));
    if (snapshot.crypto?.missing_assets?.length) lines.push(label('Cripto: hay activos sin cotizaci\u00f3n; su valoraci\u00f3n est\u00e1 incompleta.', 'Crypto: some assets have no price; their valuation is incomplete.'));
    if (!snapshot.crypto?.funding_included) lines.push(label('Funding pendiente de captura.', 'Funding capture pending.'));
  }
  lines.push('', label('Saldos de distintas fechas, no en tiempo real. Las posiciones forman parte de los saldos; no son importes adicionales. Las restas se descuentan una sola vez.', 'Balances have different dates and are not real-time. Positions are part of the balances, not additional amounts. Deductions are applied once.'),
    label('Patrimonio no equivale a efectivo retirable: pensiones, asociaci\u00f3n, ESPP y productos de inversi\u00f3n tienen condiciones. Las restas no constituyen un inventario completo de deudas.', 'Net worth is not withdrawable cash: pensions, association, ESPP and investment products have conditions. Deductions are not a complete debt inventory.'));
  return lines.join('\n');
}
let copyingSummary = false;
select('#copy-summary').addEventListener('click', async () => {
  if (!snapshot || copyingSummary) return;
  if (hiddenAmounts) { showToast(I18n.translate('Muestra los importes para copiar el resumen')); return; }
  const button = select('#copy-summary');
  copyingSummary = true;
  button.disabled = true;
  try {
    const text = wealthSummaryText();
    if (!text || !navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(text);
    showToast(I18n.translate('Resumen patrimonial copiado'));
  } catch {
    showToast(I18n.translate('No se pudo copiar. Intenta de nuevo desde DEX.'));
  } finally {
    copyingSummary = false;
    button.disabled = !snapshot;
  }
});
function renderSummary() {
  select('#copy-summary').disabled = copyingSummary;
  const combined = currency === 'TOTAL';
  const combinedTotal = selectedTotal();
  const denomination = combined ? 'USD' : currency;
  const accounts = snapshot.accounts.filter(account => combined ? !excludedSources.has(account.source) : account.currency === currency);
  const total = combined ? combinedTotal.net : snapshot.adjusted_totals[currency];
  const deduction = (combined ? combinedTotal.deductions : snapshot.deductions_by_currency[currency]) || '0';
  const gross = combined ? combinedTotal.gross : snapshot.totals[currency];
  select('#balance-label').textContent = combined ? (combinedTotal.excludedCount ? 'Tu selecci\u00f3n' : 'Total') : currency === 'USD' ? 'Cuentas en d\u00f3lares' : 'Cuentas en colones';
  select('#composition-open').hidden = !combined;
  select('#composition-open').classList.toggle('active', combinedTotal.excludedCount > 0);
  select('#composition-label').textContent = combinedTotal.excludedCount ? `${combinedTotal.excludedCount} excluido(s)` : 'Incluir en el total';
  select('#deduction-breakdown').hidden = decimal(deduction) === 0n;
  select('#deduction-breakdown').innerHTML = line(combined ? 'Antes de restas' : 'Saldo registrado', gross == null ? '\u2014' : money(gross, denomination)) + line('Dinero excluido', '\u2212' + money(deduction, denomination));
  select('#balance').innerHTML = total == null ? '\u2014' : money(total, denomination, true);
  balanceMarkup = select('#balance').innerHTML;
  renderFx(combined);
  select('#balance').classList.toggle('compact', !hiddenAmounts && select('#balance').textContent.length > 13);
  renderDistribution(combined ? combinedTotal.items.filter(item => item.usd_value != null).map(item => ({...item, balance: item.usd_value})) : accounts);
}
function renderFx(combined) {
  select('#fx-info').hidden = !combined;
  if (!combined) return;
  const total = selectedTotal();
  const fx = total.fx;
  const missing = total.missing_sources.map(source => entity(source).name).join(', ');
  let status = '';
  if (fx.crc_per_usd && fx.updated_at) {
    status = '';
    if (fx.state === 'stale') status = 'Cambio pendiente de actualizar';
    if (fx.state === 'expired') status = 'Cambio vencido';
  } else status = 'Tipo de cambio pendiente';
  select('#fx-info').innerHTML = `${status ? `<p>${status}</p>` : ''}${total.net == null && total.state === 'espp_reconciliation_pending' ? '<p>Compra ESPP pendiente de confirmar en IBKR.</p>' : ''}${missing ? `<p>${escapeHTML(missing)} pendiente de incluir.</p>` : ''}<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">Rates By Exchange Rate API</a>`;
  if (snapshot.crypto?.state === 'stale') select('#fx-info').insertAdjacentHTML('afterbegin', `<p>${I18n.translate('Binance: ultima captura o precio pendiente de actualizar.')}</p>`);
  if (snapshot.crypto?.assets?.length && snapshot.crypto.missing_assets?.length) select('#fx-info').insertAdjacentHTML('afterbegin', `<p>${escapeHTML(snapshot.crypto.missing_assets.join(', '))}: ${I18n.translate('Pendiente de captura')}</p>`);
  if (snapshot.crypto?.assets?.length && !snapshot.crypto.funding_included) select('#fx-info').insertAdjacentHTML('afterbegin', `<p>${I18n.translate('Funding pendiente de captura.')}</p>`);
}
function renderAccounts() {
  if (!snapshot) return;
  const query = select('#search').value.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const filtered = snapshot.accounts.filter(account => {
    const text = `${entity(account.source).name} ${accountTitle(account)} ${account.currency}`.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return text.includes(query) && (filter === 'all' || filter === account.currency || (filter === 'investments' && entity(account.source).category === 'investments'));
  });
  const sort = select('#sort').value;
  filtered.sort((first, second) => {
    if (sort === 'date') return second.as_of.localeCompare(first.as_of);
    if (sort === 'balance') {
      if (first.currency !== second.currency) return first.currency.localeCompare(second.currency);
      const diff = decimal(second.balance) - decimal(first.balance);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    }
    return entity(first.source).name.localeCompare(entity(second.source).name);
  });
  select('#all-accounts').innerHTML = filtered.length ? filtered.map(accountRow).join('') : `<div class="empty">${icon('search')}No hay cuentas con este filtro.</div>`;
}
function renderSettings() {
  if (!snapshot) return;
  select('#connections-list').innerHTML = snapshot.coverage.map(source => `<button class="setting-row" data-connection="${escapeHTML(source.source)}">${entityIcon(source.source)}<span class="setting-label">${escapeHTML(entity(source.source).name)}${source.enabled && source.state !== 'observed' ? '<span>Pendiente de captura</span>' : ''}</span><span class="connection-state ${source.state === 'observed' ? 'observed' : ''}">${icon(source.state === 'observed' ? 'circle-check' : 'clock-3')}${source.source === 'binance' && snapshot.crypto?.state === 'stale' ? I18n.translate('Sin actualizar') : source.state === 'observed' ? 'Registrado' : source.state === 'projected' ? 'Proyecci\u00f3n' : 'Pendiente'}</span>${icon('chevron-right').replace('<i ', '<i class="account-chevron" ')}</button>`).join('');
  select('#about-mode').textContent = snapshot.demo ? 'Demostraci\u00f3n local' : 'Resumen privado local';
}
function renderPrivacy() {
  select('#privacy').setAttribute('aria-pressed', String(hiddenAmounts));
  const label = hiddenAmounts ? 'Mostrar importes' : 'Ocultar importes';
  select('#privacy').setAttribute('aria-label', label);
  select('#privacy').title = label;
  select('#privacy').innerHTML = icon(hiddenAmounts ? 'eye-off' : 'eye');
  select('#privacy-setting').checked = hiddenAmounts;
}
function render() {
  if (!snapshot) return;
  restoreDevicePreferences();
  renderDeviceSettings();
  document.body.classList.remove('loading');
  renderSummary(); renderAccounts(); renderSettings(); renderPrivacy(); renderAdjustments(); renderPayroll(); renderHistory(); renderPerformance(); renderMarket(); renderAutomation(); setNotice();
  DexPlan.render();
  DexExpenses.render();
  if (currentDetail && !['adjustment', 'salary', 'benefits', 'planning', 'fire'].includes(currentDetail.kind) && select('#detail').open) renderDetail(currentDetail);
  icons();
  if (Portal.enabled) {
    all('[data-new-adjustment], #salary-setting').forEach(button => { button.disabled = !snapshot.remote_editing?.enabled; });
    select('#about-mode').textContent = I18n.translate('Lectura privada cifrada');
    select('.settings-footnote').textContent = 'Datos privados en Google Sheets. Importaciones de solo lectura.';
    const date = snapshot.published_at;
    select('#portal-date').textContent = date ? I18n.translate('Resumen publicado') + ': ' + new Intl.DateTimeFormat(I18n.locale, {dateStyle: 'long', timeStyle: 'short'}).format(new Date(date)) : I18n.translate('Fecha de publicaci\u00f3n no disponible');
    renderRemoteEdits();
  }
}
async function checkDeviceProfile(data) {
  const destination = data.remote_editing?.spreadsheet;
  if (!Portal.enabled || !destination) return;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(destination));
  const profile = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const previous = preference('settings-profile', '');
  if (previous && previous !== profile) resetDeviceBackup();
  if (previous !== profile) savePreference('settings-profile', profile);
}
function restoreDevicePreferences() {
  const revision = snapshot.planning?.device_settings_revision;
  const settings = snapshot.planning?.device_settings;
  const receipt = snapshot.remote_editing?.receipts?.find(item => item.id === deviceRequest);
  if (receipt) {
    if (receipt.state === 'applied' && !deviceDirty) savePreference('fire-dirty', false);
    if (receipt.state === 'applied' && deviceRequest === revision) {
      appliedDeviceRevision = revision;
      savePreference('settings-revision', revision);
    } else if (receipt.state !== 'applied') backupFailed(true);
    deviceRequest = '';
    savePreference('settings-request', '');
    if (receipt.state !== 'applied') {
      deviceDirty = true;
      savePreference('settings-dirty', true);
    }
  }
  deviceConflict = !!(deviceDirty && revision && revision !== appliedDeviceRevision);
  if (deviceConflict || deviceRequest) return;
  if (!revision || !settings || revision === appliedDeviceRevision) return;
  appliedDeviceRevision = revision;
  savePreference('settings-revision', revision);
  currency = settings.currency;
  hiddenAmounts = settings.privacy;
  excludedSources = new Set(settings.excludedSources.filter(key => Object.hasOwn(selectionNames, key)));
  savePreference('currency', currency);
  savePreference('privacy', hiddenAmounts);
  savePreference('excluded-sources', JSON.stringify([...excludedSources]));
  savePreference('motion', settings.motion);
  select('#motion-setting').checked = settings.motion;
  document.body.classList.toggle('reduce-motion', settings.motion);
  updateCurrency();
  select('#theme-setting').value = settings.theme;
  select('#theme-setting').dispatchEvent(new Event('change'));
  I18n.setLanguage(settings.language);
}
function scheduleDeviceBackup() {
  clearTimeout(deviceTimer);
  if (!Portal.persistent || Portal.cached || failedRefresh || deviceFailed) return;
  if (!Portal.enabled || !select('#device-auto').checked || !deviceDirty || deviceConflict || deviceRequest ||
      !Portal.canEdit || !navigator.onLine || !snapshot?.remote_editing?.queue_available || deviceSettingsSaving) return;
  deviceTimer = setTimeout(() => {
    if (!pending && !Portal.cached && !failedRefresh && !deviceConflict && !deviceRequest && deviceDirty && Portal.canEdit && navigator.onLine &&
        select('#device-auto').checked && !select('#device-settings-save').disabled) saveDeviceSettings(true);
  }, 2500);
}
function markDeviceChange() {
  if (!snapshot?.planning?.device_settings_editable || !Portal.enabled) return;
  deviceGeneration++;
  deviceDirty = true;
  savePreference('settings-dirty', true);
  renderDeviceSettings();
  scheduleDeviceBackup();
}
function renderDeviceSettings() {
  if (!snapshot) return;
  select('#device-auto-row').hidden = !Portal.persistent;
  select('#device-use-remote').hidden = !deviceConflict || !!deviceRequest;
  select('#device-settings-group').hidden = !snapshot.planning?.device_settings_editable;
  const queued = !!deviceRequest || snapshot.remote_editing?.requests?.some(item => item.kind === 'planning' && item.state === 'pending');
  select('#device-settings-save').disabled = deviceSettingsSaving || queued || (Portal.enabled && !snapshot.remote_editing?.enabled);
  const label = queued ? 'Cambio de plan pendiente de aplicar' : deviceConflict ? 'Otra copia disponible. Revisa tus cambios.' :
    deviceDirty ? 'Cambios sin respaldar' : snapshot.planning?.device_settings_revision ? 'Hay una copia de configuracion en DEX' : 'Sin respaldo de preferencias';
  const applied = snapshot.planning?.device_settings_applied_on;
  const status = deviceConflict || queued ? label : deviceFailed ? 'Reintenta el respaldo manualmente' :
    deviceDirty && !Portal.canEdit ? 'Cambios sin respaldar. Autoriza la edicion.' : label;
  select('#device-settings-status').textContent = I18n.translate(status) + (applied ? ` · ${applied}` : '');
}
async function saveDeviceSettings(automatic = false) {
  if (deviceSettingsSaving || deviceRequest || !snapshot?.planning?.device_settings_editable) return;
  clearTimeout(deviceTimer);
  if (automatic && (!Portal.persistent || !Portal.canEdit || deviceConflict || !navigator.onLine)) return;
  if (Portal.enabled && !Portal.canEdit) {
    select('#portal-edit-consent').hidden = false;
    select('#portal-edit-consent').open = true;
    select('#portal-edit-consent').scrollIntoView({block: 'nearest'});
    showToast('Autoriza la edicion con Google.'); return;
  }
  if (deviceConflict && !confirm(I18n.translate('¿Reemplazar la copia de DEX con los ajustes de este dispositivo?'))) return;
  const generation = deviceGeneration;
  const destination = snapshot.remote_editing?.spreadsheet;
  deviceSettingsSaving = true;
  renderDeviceSettings();
  try {
    const revision = snapshot.planning.revision;
    const settings = {theme: select('#theme-setting').value, language: I18n.language, currency,
      privacy: hiddenAmounts, motion: select('#motion-setting').checked,
      excludedSources: [...excludedSources], fire: await DexFire.exportSettings()};
    const change = {operation: 'device_settings', revision, settings};
    if (Portal.enabled) {
      if (generation !== deviceGeneration || revision !== snapshot?.planning?.revision) return;
      if (automatic && (!select('#device-auto').checked || deviceConflict || !navigator.onLine || Portal.cached || !Portal.persistent)) return;
      const result = await Portal.submit('planning', change);
      if (!snapshot || !Portal.connected || destination !== snapshot.remote_editing?.spreadsheet) return;
      backupFailed(false);
      deviceRequest = result.id;
      savePreference('settings-request', deviceRequest);
      deviceDirty = generation !== deviceGeneration;
      savePreference('settings-dirty', deviceDirty);
      if (!automatic) showToast('Solicitud enviada. Pendiente de aplicar.');
      if (!currentDetail) await load();
    }
    else {
      const response = await fetch('/api/planning', {method: 'POST', headers: {'X-DEX-Client': 'pwa', 'Content-Type': 'application/json'}, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(12000), body: JSON.stringify(change)});
      if (!response.ok) throw new Error('No se pudo guardar la configuracion. Actualiza antes de reintentar.');
      const data = await response.json(); validateSnapshot(data); snapshot = data;
      render(); showToast('Configuracion respaldada');
    }
  } catch (error) {
    if (Portal.enabled && Portal.connected) backupFailed(true);
    showToast(I18n.translate(error.message));
  } finally {
    deviceSettingsSaving = false;
    renderDeviceSettings();
    if (generation !== deviceGeneration) scheduleDeviceBackup();
  }
}
select('#device-settings-save').addEventListener('click', () => saveDeviceSettings());
select('#device-auto').checked = preference('settings-auto', '') === 'true';
select('#device-auto').addEventListener('change', event => {
  savePreference('settings-auto', event.target.checked);
  scheduleDeviceBackup();
});
select('#device-use-remote').addEventListener('click', () => {
  if (!deviceConflict || deviceRequest || deviceSettingsSaving || !confirm(I18n.translate('¿Descartar los cambios locales y usar la copia de DEX?'))) return;
  backupFailed(false);
  savePreference('fire-dirty', false);
  DexFire.useRemote();
  deviceDirty = false;
  savePreference('settings-dirty', false);
  render();
});
for (const id of ['theme-setting', 'motion-setting', 'language-setting', 'default-currency']) {
  select(`#${id}`).addEventListener('change', event => { if (event.isTrusted) markDeviceChange(); });
}
document.addEventListener('dex-fire-configured', markDeviceChange);
function resetDeviceBackup() {
  clearTimeout(deviceTimer);
  deviceGeneration++;
  deviceDirty = deviceFailed = deviceConflict = select('#device-auto').checked = false;
  deviceRequest = appliedDeviceRevision = '';
  for (const key of ['settings-profile', 'settings-auto', 'settings-request', 'settings-dirty', 'settings-revision', 'settings-failed', 'fire-dirty']) savePreference(key, '');
}
document.addEventListener('dex-device-forgotten', resetDeviceBackup);
globalThis.addEventListener('online', () => { if (deviceDirty && Portal.canEdit && !currentDetail) load(); });
function renderRemoteEdits() {
  if (!Portal.enabled || !snapshot) return;
  const status = snapshot.remote_editing;
  select('#portal-edit-consent').hidden = !status?.enabled || Portal.canEdit;
  select('#google-edit').disabled = Portal.editConnecting;
  select('#portal-edit-permission').hidden = !Portal.canEdit;
  select('#portal-edit-permission').textContent = I18n.translate('Edici\u00f3n autorizada en esta sesi\u00f3n');
  const container = select('#portal-edit-status');
  container.hidden = !status?.enabled;
  if (!status?.enabled) return;
  if (Portal.persistent && !Portal.canEdit) { container.hidden = true; return; }
  if (!status.queue_available) { container.textContent = I18n.translate('Estado de cambios no disponible. Actualiza antes de editar.'); return; }
  const requests = status.requests || [];
  const pendingRequests = requests.filter(item => item.state === 'pending');
  const recent = requests.filter(item => item.state !== 'pending').slice(-3);
  const labels = {pending: 'Pendiente de la pr\u00f3xima ejecuci\u00f3n diaria', applied: 'Aplicado', conflict: 'No aplicado: cambi\u00f3 en otra sesi\u00f3n. Revisa y vuelve a editar.', invalid: 'No aplicado: datos no v\u00e1lidos. Revisa y vuelve a editar.'};
  container.innerHTML = [...pendingRequests, ...recent].map(item => `<p class="subtle">${escapeHTML(I18n.translate(item.kind === 'salary' ? 'Salario mensual' : item.kind === 'benefits' ? 'ESPP y asociaci\u00f3n' : item.kind === 'planning' ? 'Plan' : 'Resta'))}: ${escapeHTML(I18n.translate(labels[item.state] || labels.invalid))}</p>`).join('');
  container.hidden = !requests.length;
}
async function queueRemoteChange(kind, change) {
  const result = await Portal.submit(kind, change);
  const status = snapshot.remote_editing;
  status.requests ||= [];
  if (!status.requests.some(item => item.id === result.id)) status.requests.push({id: result.id, kind, state: 'pending'});
  currentDetail = null;
  closeSheet();
  render();
  showToast('Solicitud enviada. Pendiente de aplicar.');
  await load();
}
function line(label, content) { return `<div class="detail-line"><span>${escapeHTML(label)}</span><span>${content}</span></div>`; }
function periodMarkup(account) {
  const activity = account.period_activity;
  if (!activity || !['bank', 'pension', 'broker'].includes(activity.kind)) return '';
  if (activity.kind === 'broker') {
    const changes = activity.changes || {};
    const earned = ['dividends', 'brokerInterest', 'bondInterest', 'insuredDepositInterest'].reduce((sum, key) => sum + decimal(changes[key] || '0'), 0n);
    const change = decimal(activity.closing) - decimal(activity.opening);
    const names = {deposits: 'Dep\u00f3sitos', withdrawals: 'Retiros', commissions: 'Comisiones', clientFees: 'Cargos al cliente', accountTransfers: 'Transferencias de cuenta', internalTransfers: 'Transferencias internas', linkingAdjustments: 'Ajustes de vinculaci\u00f3n', debitCardActivity: 'Actividad de tarjeta', billPay: 'Pagos de facturas', dividends: 'Dividendos', brokerInterest: 'Intereses', bondInterest: 'Intereses de bonos', netTradesSales: 'Ventas de posiciones', netTradesPurchases: 'Compras de posiciones', otherFees: 'Otros cargos', advisorFees: 'Cargos de asesor\u00eda', brokerFees: 'Cargos del broker', paymentInLieu: 'Pagos sustitutivos', transactionTax: 'Impuestos de operaciones', withholdingTax: 'Retenciones', withholdingCollectedTax: 'Retenciones recaudadas', salesTax: 'Impuestos de ventas', otherIncome: 'Otros ingresos', other: 'Otros movimientos', insuredDepositInterest: 'Intereses de dep\u00f3sitos', referralFee: 'Bonificaciones', donations: 'Donaciones'};
    return `<section class="period-insight"><h3>${I18n.translate('Este periodo')}</h3><p class="subtle">${escapeHTML(dateLabel(activity.start, true))} &ndash; ${escapeHTML(dateLabel(activity.end, true))}</p><p class="insight-value sensitive">${money(decimalString(earned !== 0n ? earned : change), account.currency)}</p><p class="subtle">${I18n.translate(earned !== 0n ? 'Dividendos e intereses reportados' : 'Cambio de efectivo')}</p><details class="disclosure"><summary>${I18n.translate('Ver desglose')}</summary>${line(I18n.translate('Efectivo inicial'), money(activity.opening, account.currency))}${Object.entries(changes).filter(([key, value]) => names[key] && decimal(value) !== 0n).map(([key, value]) => line(I18n.translate(names[key]), money(value, account.currency))).join('')}${line(I18n.translate('Efectivo final'), money(activity.closing, account.currency))}<p class="subtle">${I18n.translate('Flujos de efectivo del informe. Dividendos e intereses antes de los cargos y retenciones mostrados; no son la ganancia de las posiciones.')}</p></details></section>`;
  }
  const pension = activity.kind === 'pension';
  const change = decimal(activity.closing) - decimal(activity.opening);
  const earned = pension ? decimal(activity.earnings) + decimal(activity.fees) : decimal(activity.interest);
  const title = pension ? 'Rendimientos menos comisiones' : earned !== 0n ? 'Intereses acreditados' : 'Cambio de saldo';
  const fields = pension ? [['contributions', 'Aportes del periodo'], ['earnings', 'Rendimientos reportados'], ['fees', 'Comisiones'], ['transfers', 'Traslados'], ['withdrawals', 'Retiros'], ['corrections', 'Correcciones']] : [['inflows', 'Entradas'], ['outflows', 'Salidas'], ['salary', 'Quincenas identificadas'], ['card_payments', 'Pagos a tarjetas']];
  return `<section class="period-insight"><h3>${I18n.translate('Este periodo')}</h3><p class="subtle">${escapeHTML(dateLabel(activity.start, true))} &ndash; ${escapeHTML(dateLabel(activity.end, true))}</p><p class="insight-value sensitive">${money(decimalString(pension || earned !== 0n ? earned : change), account.currency)}</p><p class="subtle">${I18n.translate(title)}</p><details class="disclosure"><summary>${I18n.translate('Ver desglose')}</summary>${line(I18n.translate('Saldo inicial'), money(activity.opening, account.currency))}${fields.filter(([key]) => activity[key] != null && decimal(activity[key]) !== 0n).map(([key, label]) => line(I18n.translate(label), money(activity[key], account.currency))).join('')}${line(I18n.translate('Saldo final'), money(activity.closing, account.currency))}${line(I18n.translate('Cambio de saldo'), money(decimalString(change), account.currency))}<p class="subtle">${I18n.translate(pension ? 'Importes del periodo completo, no una rentabilidad mensual.' : 'Entradas y salidas incluyen transferencias. Los pagos a tarjetas no detallan las compras.')}</p></details></section>`;
}

let perspectiveView = 'balance';
let projectionYears = 10;
const projectionRates = new Map();
const projectionContributions = new Map();
let projectionUseGeneralRate = true;
let projectionGeneralRate = '7';
let projectionVariation = '0';
let projectionSelectedYear = null;
let projectionChartModel = null;
function perspectiveModel() {
  const total = selectedTotal();
  if (total.gross == null) return null;
  const groups = new Map();
  const entities = new Map();
  let bitcoin = 0n;
  let stocks = 0n;
  let colones = 0n;
  const add = (map, key, value) => map.set(key, (map.get(key) || 0n) + value);
  for (const item of total.items) {
    const value = decimal(item.usd_value);
    const account = snapshot.accounts.find(account => account.id === item.id);
    let group = item.availability === 'available' ? 'Cuentas disponibles' : item.availability === 'restricted' ? 'Fondos restringidos' : item.availability === 'conditional' ? 'Disponibilidad condicionada' : 'Otros saldos';
    if (item.kind === 'projection') group = 'Proyecciones de planilla';
    if (item.currency === 'CRC') colones += value;
    if (item.source === 'binance') {
      group = 'Criptoactivos';
      bitcoin += (account?.positions || []).filter(position => position.symbol === 'BTC').reduce((sum, position) => sum + decimal(position.market_value), 0n);
    }
    if (item.source === 'ibkr') {
      const cash = decimal(account?.components?.cash || '0');
      add(groups, 'Efectivo en IBKR', cash);
      add(groups, 'Posiciones y devengados', value - cash);
      stocks += (account?.positions || []).filter(position => position.currency === 'USD').reduce((sum, position) => sum + decimal(position.market_value), 0n);
    } else add(groups, group, value);
    add(entities, entity(item.source).name, value);
  }
  colones -= decimal(snapshot.deductions_by_currency?.CRC || '0') * 10n ** 20n / decimal(total.fx.crc_per_usd);
  const positive = [...entities.values()].reduce((sum, value) => sum + (value > 0n ? value : 0n), 0n);
  return {total, groups, entities: [...entities].sort((left, right) => left[1] === right[1] ? 0 : left[1] > right[1] ? -1 : 1), positive, bitcoin, stocks, colones};
}
function projectionAssets(model) {
  const assets = [];
  let remaining = decimal(model.total.deductions || '0');
  const distribute = (rows, deduction) => {
    let positive = rows.reduce((sum, row) => sum + (row.amount > 0n ? row.amount : 0n), 0n);
    let rest = deduction > positive ? positive : deduction;
    const used = rest;
    for (const row of rows) {
      if (row.amount <= 0n) continue;
      const share = rest * row.amount / positive;
      positive -= row.amount;
      row.amount -= share;
      rest -= share;
    }
    return used;
  };
  for (const item of model.total.items) {
    const account = snapshot.accounts.find(account => account.id === item.id);
    const value = decimal(item.usd_value);
    const rows = [];
    if (account && ['ibkr', 'binance'].includes(item.source)) {
      for (const position of account.positions || []) {
        const key = `${item.id}:${position.symbol}`;
        const amount = position.currency === 'CRC' ? decimal(position.market_value) * 10n ** 20n / decimal(model.total.fx.crc_per_usd) : decimal(position.market_value);
        const existing = rows.find(row => row.key === key);
        if (existing) existing.amount += amount;
        else rows.push({key, label: position.symbol, source: entity(item.source).name, amount});
      }
    }
    const residual = value - rows.reduce((sum, row) => sum + row.amount, 0n);
    if (residual !== 0n || !rows.length) rows.push({key: item.id, label: rows.length ? 'Efectivo y devengados' : account ? accountTitle(account) : selectionNames[item.key] || entity(item.source).name, source: entity(item.source).name, amount: residual});
    const rawDeduction = decimal(snapshot.deductions_by_account?.[item.id] || '0');
    const deduction = item.currency === 'CRC' ? rawDeduction * 10n ** 20n / decimal(model.total.fx.crc_per_usd) : rawDeduction;
    remaining -= distribute(rows, deduction < remaining ? deduction : remaining);
    assets.push(...rows);
  }
  remaining -= distribute(assets, remaining);
  if (remaining > 0n) assets.push({key: 'uncovered-deductions', label: 'Restas sin saldo', source: 'Dinero excluido', amount: -remaining, fixed: true});
  return assets;
}
function monthlyContributionFactor(annualFactor) {
  const scale = 10n ** 20n;
  const target = annualFactor * scale ** 11n;
  let lower = 0n;
  let upper = annualFactor > scale ? annualFactor : scale;
  while (upper - lower > 1n) {
    const middle = (lower + upper) / 2n;
    if (middle ** 12n <= target) lower = middle;
    else upper = middle;
  }
  const monthlyFactor = upper ** 12n === target ? upper : lower;
  let accumulated = 0n;
  for (let month = 0; month < 12; month++) accumulated = accumulated * monthlyFactor / scale + scale;
  return accumulated;
}
function compoundProjection(assets, years, rates = projectionRates, contributions = projectionContributions, variation = '0') {
  const scale = 10n ** 20n;
  const balances = assets.map(asset => asset.amount);
  const points = [balances.reduce((sum, value) => sum + value, 0n)];
  const factors = new Map();
  const terms = assets.map(asset => {
    const rawRate = asset.fixed ? 0n : decimal(rates.get(asset.key) || '0') + decimal(variation);
    const rate = rawRate < -100n * scale ? -100n * scale : rawRate;
    const annualFactor = scale + rate / 100n;
    const contribution = asset.fixed ? 0n : decimal(contributions.get(asset.key) || '0');
    if (contribution && !factors.has(annualFactor)) factors.set(annualFactor, monthlyContributionFactor(annualFactor));
    return {annualFactor, annualContribution: contribution ? contribution * factors.get(annualFactor) / scale : 0n};
  });
  for (let year = 1; year <= years; year++) {
    assets.forEach((asset, index) => {
      balances[index] = balances[index] * terms[index].annualFactor / scale + terms[index].annualContribution;
    });
    points.push(balances.reduce((sum, value) => sum + value, 0n));
  }
  return points;
}
function projectionScenarios(assets) {
  const rates = projectionUseGeneralRate ? new Map(assets.map(asset => [asset.key, projectionGeneralRate])) : projectionRates;
  const monthly = assets.reduce((sum, asset) => sum + (asset.fixed ? 0n : decimal(projectionContributions.get(asset.key) || '0')), 0n);
  const central = compoundProjection(assets, projectionYears, rates);
  return {
    central,
    lower: compoundProjection(assets, projectionYears, rates, projectionContributions, decimalString(-decimal(projectionVariation))),
    upper: compoundProjection(assets, projectionYears, rates, projectionContributions, projectionVariation),
    principal: central.map((value, year) => central[0] + monthly * 12n * BigInt(year)),
    monthly,
  };
}
function drawProjection(scenarios) {
  const points = scenarios.central;
  const chart = select('#projection-chart');
  if (!chart) return;
  const width = chart.clientWidth;
  const height = 224;
  const scale = Math.min(devicePixelRatio || 1, 3);
  chart.width = Math.round(width * scale);
  chart.height = Math.round(height * scale);
  const context = chart.getContext('2d');
  if (hiddenAmounts || !width) return;
  context.scale(scale, scale);
  const style = getComputedStyle(chart);
  const values = points.map(value => Number(value) / 1e20);
  const lower = scenarios.lower.map(value => Number(value) / 1e20);
  const upper = scenarios.upper.map(value => Number(value) / 1e20);
  const principal = scenarios.principal.map(value => Number(value) / 1e20);
  const low = Math.min(0, ...values, ...lower, ...upper, ...principal);
  const high = Math.max(0, ...values, ...lower, ...upper, ...principal);
  const span = high - low || 1;
  const left = 56;
  const right = width - 12;
  const top = 14;
  const bottom = height - 30;
  const vertical = value => bottom - (value - low) / span * (bottom - top);
  const horizontal = index => left + index / (values.length - 1) * (right - left);
  const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 1});
  context.font = `11px ${style.getPropertyValue('--font')}`;
  context.textBaseline = 'middle';
  context.textAlign = 'right';
  context.fillStyle = style.getPropertyValue('--label-2');
  context.strokeStyle = style.getPropertyValue('--sep');
  context.lineWidth = 1;
  for (let tick = 0; tick <= 3; tick++) {
    const value = low + span * tick / 3;
    const heightAtTick = vertical(value);
    context.fillText(`$${compact.format(value)}`, left - 8, heightAtTick);
    context.beginPath(); context.moveTo(left, heightAtTick); context.lineTo(right, heightAtTick); context.stroke();
  }
  context.fillStyle = style.getPropertyValue('--label-3');
  context.globalAlpha = .3;
  context.beginPath(); context.moveTo(left, vertical(0));
  principal.forEach((value, index) => context.lineTo(horizontal(index), vertical(value)));
  context.lineTo(right, vertical(0)); context.closePath(); context.fill();
  context.globalAlpha = 1;
  context.fillStyle = style.getPropertyValue('--projection-band');
  context.globalAlpha = .18;
  context.beginPath();
  upper.forEach((value, index) => index ? context.lineTo(horizontal(index), vertical(value)) : context.moveTo(horizontal(index), vertical(value)));
  for (let index = lower.length - 1; index >= 0; index--) context.lineTo(horizontal(index), vertical(lower[index]));
  context.closePath(); context.fill(); context.globalAlpha = 1;
  for (let index = 0; index < values.length - 1; index++) {
    const start = values[index] - principal[index];
    const end = values[index + 1] - principal[index + 1];
    const fill = (from, to, initial, final, baseStart, baseEnd, positive) => {
      context.fillStyle = style.getPropertyValue(positive ? '--tint' : '--down');
      context.globalAlpha = .1;
      context.beginPath();
      context.moveTo(from, vertical(baseStart));
      context.lineTo(from, vertical(initial));
      context.lineTo(to, vertical(final));
      context.lineTo(to, vertical(baseEnd));
      context.closePath(); context.fill();
      context.globalAlpha = 1;
    };
    if (start * end < 0) {
      const fraction = -start / (end - start);
      const cross = horizontal(index) + (horizontal(index + 1) - horizontal(index)) * fraction;
      const base = principal[index] + (principal[index + 1] - principal[index]) * fraction;
      fill(horizontal(index), cross, values[index], base, principal[index], base, start > 0);
      fill(cross, horizontal(index + 1), base, values[index + 1], base, principal[index + 1], end > 0);
    } else fill(horizontal(index), horizontal(index + 1), values[index], values[index + 1], principal[index], principal[index + 1], (start || end) >= 0);
  }
  context.strokeStyle = style.getPropertyValue('--label-2');
  context.setLineDash([3, 4]);
  context.beginPath();
  principal.forEach((value, index) => index ? context.lineTo(horizontal(index), vertical(value)) : context.moveTo(horizontal(index), vertical(value)));
  context.stroke();
  context.strokeStyle = style.getPropertyValue('--projection-band');
  for (const series of [lower, upper]) {
    context.beginPath();
    series.forEach((value, index) => index ? context.lineTo(horizontal(index), vertical(value)) : context.moveTo(horizontal(index), vertical(value)));
    context.stroke();
  }
  context.setLineDash([]);
  context.strokeStyle = style.getPropertyValue(values.at(-1) < principal.at(-1) ? '--down' : '--tint');
  context.lineWidth = 2.5;
  context.lineCap = 'round'; context.lineJoin = 'round';
  context.beginPath();
  values.forEach((value, index) => {
    if (index === 0) context.moveTo(horizontal(index), vertical(value));
    else context.lineTo(horizontal(index), vertical(value));
  });
  context.stroke();
  if (projectionSelectedYear != null) {
    context.strokeStyle = style.getPropertyValue('--label-2');
    context.lineWidth = 1;
    context.beginPath(); context.moveTo(horizontal(projectionSelectedYear), top); context.lineTo(horizontal(projectionSelectedYear), bottom); context.stroke();
    context.fillStyle = style.getPropertyValue('--label');
    context.fillRect(horizontal(projectionSelectedYear) - 3, vertical(values[projectionSelectedYear]) - 3, 6, 6);
  }
  context.fillStyle = style.getPropertyValue('--label-2');
  context.textBaseline = 'bottom';
  const ticks = [...new Set([0, Math.floor((values.length - 1) / 2), values.length - 1])];
  for (const year of ticks) {
    context.textAlign = year === 0 ? 'left' : year === values.length - 1 ? 'right' : 'center';
    context.fillText(year === 0 ? I18n.translate('Hoy') : `${I18n.translate('A\u00f1o')} ${year}`, horizontal(year), height - 3);
  }
}
function updateProjectionReadout() {
  const model = projectionChartModel;
  if (!model || !select('#projection-chart')) return;
  const year = projectionSelectedYear ?? projectionYears;
  const growth = model.central[year] - model.principal[year];
  select('#scenario-result').innerHTML = money(decimalString(model.central[year]), 'USD');
  select('#projection-gain').innerHTML = money(decimalString(growth), 'USD');
  select('#projection-deposited').innerHTML = money(decimalString(model.monthly * 12n * BigInt(year)), 'USD');
  select('#projection-lower').innerHTML = money(decimalString(model.lower[year]), 'USD');
  select('#projection-upper').innerHTML = money(decimalString(model.upper[year]), 'USD');
  select('#projection-end').textContent = `${I18n.translate('A\u00f1o')} ${year}`;
  const chart = select('#projection-chart');
  chart.setAttribute('aria-valuenow', String(year));
  chart.setAttribute('aria-valuemax', String(projectionYears));
  chart.setAttribute('aria-valuetext', hiddenAmounts ? I18n.translate('Importes ocultos') : `${I18n.translate('A\u00f1o')} ${year}: ${money(decimalString(model.central[year]), 'USD')}`);
  drawProjection(model);
}
function bindProjectionChart() {
  const chart = select('#projection-chart');
  let keyboardInteraction = false;
  let touchGesture = null;
  const choose = event => {
    if (hiddenAmounts || !projectionChartModel || event.isPrimary === false) return;
    const bounds = chart.getBoundingClientRect();
    const horizontal = (event.clientX - bounds.left) * chart.clientWidth / bounds.width;
    projectionSelectedYear = Math.max(0, Math.min(projectionYears, Math.round((horizontal - 56) / (chart.clientWidth - 68) * projectionYears)));
    updateProjectionReadout();
  };
  chart.addEventListener('pointerdown', event => {
    if (event.button !== 0 || hiddenAmounts) return;
    keyboardInteraction = false;
    chart.setPointerCapture(event.pointerId);
    if (event.pointerType === 'touch') touchGesture = {x: event.clientX, y: event.clientY, scrolling: false, horizontal: false};
    else choose(event);
  });
  chart.addEventListener('pointermove', event => {
    if (keyboardInteraction) return;
    if (event.pointerType === 'touch') {
      if (!touchGesture || touchGesture.scrolling) return;
      if (!touchGesture.horizontal) {
        const distanceX = Math.abs(event.clientX - touchGesture.x);
        const distanceY = Math.abs(event.clientY - touchGesture.y);
        if (Math.max(distanceX, distanceY) < 8) return;
        if (distanceY >= distanceX) { touchGesture.scrolling = true; return; }
        touchGesture.horizontal = true;
      }
    }
    if (event.pointerType === 'mouse' || chart.hasPointerCapture(event.pointerId)) choose(event);
  });
  chart.addEventListener('pointerup', event => {
    if (event.pointerType === 'touch' && touchGesture && !touchGesture.scrolling) choose(event);
    touchGesture = null;
    if (chart.hasPointerCapture(event.pointerId)) chart.releasePointerCapture(event.pointerId);
  });
  chart.addEventListener('pointercancel', () => { touchGesture = null; });
  chart.addEventListener('keydown', event => {
    if (hiddenAmounts || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    keyboardInteraction = true;
    const year = projectionSelectedYear ?? projectionYears;
    projectionSelectedYear = event.key === 'Home' ? 0 : event.key === 'End' ? projectionYears : Math.max(0, Math.min(projectionYears, year + (event.key === 'ArrowRight' ? 1 : -1)));
    updateProjectionReadout();
  });
}
function syncProjectionSteppers() {
  all('.projection-stepper').forEach(control => {
    const input = control.querySelector('input');
    const value = Number(input.value || input.dataset.previousValue || '0');
    control.querySelector('[data-direction="-1"]').disabled = input.disabled || value <= Number(input.min);
    control.querySelector('[data-direction="1"]').disabled = input.disabled || value >= Number(input.max);
  });
}
function bindProjectionRepeat(button, change) {
  let timer = null;
  let pointer = null;
  let suppressClick = false;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    pointer = null;
    window.removeEventListener('blur', cancel);
    document.removeEventListener('visibilitychange', cancel);
  };
  const cancel = () => { suppressClick = true; stop(); };
  const repeat = () => {
    if (!pointer || button.disabled || !button.isConnected || !select('#detail').open || document.hidden) { cancel(); return; }
    suppressClick = true;
    change();
    timer = setTimeout(repeat, 130);
  };
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.isPrimary === false || button.disabled) return;
    stop();
    suppressClick = false;
    pointer = {id: event.pointerId, x: event.clientX, y: event.clientY};
    button.setPointerCapture(event.pointerId);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    timer = setTimeout(repeat, 450);
  });
  button.addEventListener('pointermove', event => {
    if (!pointer || event.pointerId !== pointer.id) return;
    const bounds = button.getBoundingClientRect();
    if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 8 ||
        event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) cancel();
  });
  button.addEventListener('pointerup', event => { if (pointer?.id === event.pointerId) stop(); });
  button.addEventListener('pointercancel', cancel);
  button.addEventListener('lostpointercapture', stop);
  button.addEventListener('contextmenu', event => event.preventDefault());
  button.addEventListener('click', event => {
    event.preventDefault();
    if (suppressClick && event.detail !== 0) { suppressClick = false; return; }
    if (!button.disabled) change();
  });
}
function bindProjectionInputs() {
  all('.projection-input').forEach(input => {
    input.dataset.previousValue = input.value;
    input.addEventListener('focus', () => input.select());
    input.addEventListener('click', () => input.select());
    input.addEventListener('input', () => {
      if (input.validity.valid && input.value !== '') input.dataset.previousValue = input.value;
    });
    input.addEventListener('blur', () => {
      if (!input.disabled && input.value === '') {
        input.value = input.dataset.previousValue;
        input.dispatchEvent(new Event('input', {bubbles: true}));
      }
    });
    if (!input.matches('[data-projection-rate], #projection-general, #projection-variation')) return;
    const control = document.createElement('span');
    control.className = 'projection-stepper';
    input.before(control);
    control.append(input);
    const name = input.getAttribute('aria-label') || I18n.translate(input.id === 'projection-general' ? 'Tasa general' : 'Variaci\u00f3n global');
    input.setAttribute('aria-label', name);
    for (const direction of [-1, 1]) {
      const button = document.createElement('button');
      const label = `${I18n.translate(direction < 0 ? 'Bajar' : 'Subir')}: ${name}`;
      button.type = 'button';
      button.dataset.direction = String(direction);
      button.setAttribute('aria-label', label);
      button.title = label;
      button.innerHTML = icon(direction < 0 ? 'minus' : 'plus');
      bindProjectionRepeat(button, () => {
        if (input.disabled) return;
        const current = Number(input.value || input.dataset.previousValue || '0');
        const next = Math.min(Number(input.max) * 100, Math.max(Number(input.min) * 100, Math.round(current * 100) + direction * 50));
        input.value = String(next / 100);
        input.dispatchEvent(new Event('input', {bubbles: true}));
      });
      if (direction < 0) control.prepend(button); else control.append(button);
    }
  });
  syncProjectionSteppers();
}
function renderScenario() {
  const model = perspectiveModel();
  if (!model || !select('#scenario-result')) return;
  syncProjectionSteppers();
  const invalid = all('.projection-input:not(:disabled)').some(input => !input.validity.valid || input.value === '');
  select('#projection-error').hidden = !invalid;
  select('#projection-result').hidden = invalid;
  select('#projection-schedule').hidden = invalid;
  if (invalid) { projectionChartModel = null; return; }
  const assets = projectionAssets(model);
  projectionChartModel = projectionScenarios(assets);
  const points = projectionChartModel.central;
  if (projectionSelectedYear != null) projectionSelectedYear = Math.min(projectionSelectedYear, projectionYears);
  select('#projection-start').innerHTML = money(decimalString(points[0]), 'USD');
  select('#projection-growth-legend').classList.toggle('is-loss', !hiddenAmounts && points.at(-1) < projectionChartModel.principal.at(-1));
  select('#projection-table').innerHTML = `<table><thead><tr><th scope="col">${I18n.translate('A\u00f1o')}</th><th scope="col">${I18n.translate('Crecimiento anual')}</th><th scope="col">${I18n.translate('Patrimonio')}</th></tr></thead><tbody>${points.map((value, year) => `<tr><th scope="row">${year}</th><td class="sensitive">${money(decimalString(year ? value - points[year - 1] - projectionChartModel.monthly * 12n : 0n), 'USD')}</td><td class="sensitive">${money(decimalString(value), 'USD')}</td></tr>`).join('')}</tbody></table>`;
  const rates = assets.filter(asset => !asset.fixed).map(asset => Number(projectionUseGeneralRate ? projectionGeneralRate : projectionRates.get(asset.key) || '0'));
  const lowest = rates.length ? Math.min(...rates) : 0;
  const highest = rates.length ? Math.max(...rates) : 0;
  const rateLabel = value => new Intl.NumberFormat(I18n.locale, {maximumFractionDigits: 2}).format(value) + '%';
  select('#projection-rate-summary').textContent = lowest === highest ? rateLabel(lowest) : `${rateLabel(lowest)} \u2013 ${rateLabel(highest)}`;
  select('#projection-monthly-total').innerHTML = money(decimalString(projectionChartModel.monthly), 'USD');
  select('#projection-band-label').textContent = `\u00b1${rateLabel(Number(projectionVariation)).replace('%', '')} pp`;
  select('#projection-lower-label').textContent = `\u2212${rateLabel(Number(projectionVariation)).replace('%', '')} pp`;
  select('#projection-upper-label').textContent = `+${rateLabel(Number(projectionVariation)).replace('%', '')} pp`;
  select('#projection-band-key').hidden = decimal(projectionVariation) === 0n;
  select('#projection-range-values').hidden = decimal(projectionVariation) === 0n;
  select('#projection-capital-label').textContent = I18n.translate('Capital y aportes');
  select('#projection-chart').setAttribute('aria-label', I18n.translate(hiddenAmounts ? 'Importes ocultos' : 'Proyecci\u00f3n del patrimonio'));
  updateProjectionReadout();
}
const projectionResize = new ResizeObserver(() => { if (select('#projection-chart')) renderScenario(); });
function renderPerspective() {
  const container = select('#detail-content');
  const model = perspectiveModel();
  projectionResize.disconnect();
  select('#detail-eyebrow').textContent = I18n.translate('Todo USD').toUpperCase();
  const tabs = [['balance', 'Disponible'], ['sources', 'Distribuci\u00f3n'], ['scenario', 'Proyectar']];
  if (!select('#perspective-body')) {
    container.innerHTML = `<h2 id="detail-title">${I18n.translate('Mi patrimonio')}</h2><div class="segmented perspective-tabs" role="group" aria-label="${I18n.translate('Perspectiva')}">${tabs.map(([key, label]) => `<button type="button" data-perspective="${key}" aria-pressed="${key === perspectiveView}">${I18n.translate(label)}</button>`).join('')}</div><div id="perspective-body" class="perspective-body"></div>`;
    all('[data-perspective]').forEach(button => button.addEventListener('click', () => {
      perspectiveView = button.dataset.perspective;
      renderPerspective();
    }));
    const scrollBody = select('#perspective-body');
    let lastTouch = null;
    scrollBody.addEventListener('touchstart', event => {
      lastTouch = event.touches.length === 1 ? event.touches[0].clientY : null;
    }, {passive: true});
    scrollBody.addEventListener('touchmove', event => {
      if (event.touches.length !== 1 || lastTouch == null) { lastTouch = null; return; }
      const current = event.touches[0].clientY;
      const delta = current - lastTouch;
      lastTouch = current;
      const atStart = scrollBody.scrollTop <= 0;
      const atEnd = scrollBody.scrollTop + scrollBody.clientHeight >= scrollBody.scrollHeight - 1;
      if (((delta > 0 && atStart) || (delta < 0 && atEnd)) && event.cancelable) event.preventDefault();
    }, {passive: false});
    scrollBody.addEventListener('touchend', () => { lastTouch = null; });
    scrollBody.addEventListener('touchcancel', () => { lastTouch = null; });
  }
  all('[data-perspective]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.perspective === perspectiveView)));
  const body = select('#perspective-body');
  select('.perspective-tabs').style.setProperty('--index', String(tabs.findIndex(([key]) => key === perspectiveView)));
  body.scrollTop = 0;
  if (!model) body.innerHTML = `<p class="coverage-text">${I18n.translate('Hace falta una referencia de cambio para reunir las monedas.')}</p>`;
  else if (perspectiveView === 'balance') {
    body.innerHTML = [...model.groups].filter(([, value]) => value !== 0n).map(([label, value]) => line(I18n.translate(label), money(decimalString(value), 'USD'))).join('') + (decimal(model.total.deductions || '0') !== 0n ? line(I18n.translate('Dinero excluido'), money(model.total.deductions, 'USD')) : '') + `<p class="subtle perspective-note">${I18n.translate('Antes de restas. Efectivo en IBKR no equivale a efectivo retirable; Earn y pensiones conservan sus condiciones.')}</p>`;
  } else if (perspectiveView === 'sources') {
    body.innerHTML = model.entities.filter(([, value]) => value !== 0n).map(([name, value]) => {
      const share = model.positive > 0n && value > 0n ? `${(Number(value * 1000n / model.positive) / 10).toFixed(1)}%` : '\u2014';
      return line(name, `${hiddenAmounts ? '\u2022\u2022\u2022\u2022' : share}<small class="position-name">${money(decimalString(value), 'USD')}</small>`);
    }).join('') + `<p class="subtle perspective-note">${I18n.translate('Peso sobre saldos positivos, antes de restas. Una fuente no equivale a un riesgo ni revela los activos internos de un fondo.')}</p>`;
  } else {
    const assets = projectionAssets(model);
    body.innerHTML = `
      <div class="projection-horizon"><label for="projection-years">${I18n.translate('Plazo en a\u00f1os')}</label><input id="projection-years" class="projection-input" type="number" inputmode="numeric" min="1" max="50" step="1" required value="${projectionYears}"></div>
      <input id="projection-horizon" class="projection-slider" type="range" min="1" max="50" step="1" value="${projectionYears}" aria-label="${I18n.translate('Plazo en a\u00f1os')}">
      <p id="projection-error" class="form-error" role="status" hidden>${I18n.translate('Revisa los supuestos: 1-50 a\u00f1os; tasas -100 a 100%; variaci\u00f3n 0-100 puntos; aportes 0-1,000,000 USD/mes. Hasta dos decimales.')}</p>
      <div id="projection-result"><div class="projection-headline"><div class="projection-caption"><span>${I18n.translate('Proyecci\u00f3n base')}</span><span id="projection-end"></span></div><p id="scenario-result" class="projection-total sensitive" aria-live="polite"></p></div>
        <canvas id="projection-chart" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="${projectionYears}" aria-valuenow="${projectionYears}" aria-describedby="projection-legend"></canvas>
        <div id="projection-legend" class="projection-legend"><span id="projection-capital-label" class="projection-capital-key">${I18n.translate('Capital y aportes')}</span><span id="projection-growth-legend" class="projection-growth-key">${I18n.translate('Crecimiento')}</span><span id="projection-band-key" class="projection-band-key"><span id="projection-band-label"></span></span></div>
        <div id="projection-range-values" class="projection-range-values"><div><span id="projection-lower-label" class="small-label"></span><strong id="projection-lower" class="sensitive"></strong></div><div><span id="projection-upper-label" class="small-label"></span><strong id="projection-upper" class="sensitive"></strong></div></div>
        <div class="projection-stats"><div><span class="small-label">${I18n.translate('Inicial')}</span><strong id="projection-start" class="sensitive"></strong></div><div><span class="small-label">${I18n.translate('Aportado')}</span><strong id="projection-deposited" class="sensitive"></strong></div><div><span class="small-label">${I18n.translate('Crecimiento')}</span><strong id="projection-gain" class="sensitive"></strong></div></div>
      </div>
      <details id="projection-rates" class="disclosure projection-disclosure"><summary>${I18n.translate('Tasas anuales')}<span id="projection-rate-summary" class="small-label"></span></summary>
        <p class="subtle projection-rate-note">${I18n.translate('Supuestos de proyecci\u00f3n, no tasas contratadas ni rendimientos garantizados.')}</p>
        <label class="setting-row"><span class="setting-label">${I18n.translate('Una tasa para todos')}</span><input id="projection-rate-mode" class="switch" type="checkbox" role="switch" ${projectionUseGeneralRate ? 'checked' : ''}></label>
        <label id="projection-general-row" class="projection-horizon" ${projectionUseGeneralRate ? '' : 'hidden'}><span>${I18n.translate('Tasa general')}</span><span class="projection-rate"><input id="projection-general" class="projection-input" type="number" inputmode="decimal" min="-100" max="100" step="0.01" required value="${projectionGeneralRate}" ${projectionUseGeneralRate ? '' : 'disabled'}><span>%</span></span></label>
        <label class="projection-horizon"><span>${I18n.translate('Variaci\u00f3n global')} \u00b1</span><span class="projection-rate"><input id="projection-variation" class="projection-input" type="number" inputmode="decimal" min="0" max="100" step="0.01" required value="${projectionVariation}"><span>pp</span></span></label>
        <div id="projection-individual-rates" class="projection-assets" ${projectionUseGeneralRate ? 'hidden' : ''}>${assets.map((asset, index) => `<label class="projection-row" for="projection-rate-${index}"><span class="projection-asset"><strong>${escapeHTML(I18n.translate(asset.label))}</strong><small>${escapeHTML(I18n.translate(asset.source))}<span class="sensitive">${money(decimalString(asset.amount), 'USD')}</span></small></span><span class="projection-rate"><input id="projection-rate-${index}" class="projection-input" data-projection-rate="${escapeHTML(asset.key)}" data-fixed="${Boolean(asset.fixed)}" type="number" inputmode="decimal" min="-100" max="100" step="0.01" required value="${escapeHTML(projectionRates.get(asset.key) || '0')}" ${asset.fixed || projectionUseGeneralRate ? 'disabled' : ''} aria-label="${escapeHTML(I18n.translate('Tasa anual') + ': ' + I18n.translate(asset.label) + ' (' + I18n.translate(asset.source) + ')')}"><span aria-hidden="true">%</span></span></label>`).join('')}</div></details>
      <details id="projection-contributions" class="disclosure projection-disclosure"><summary>${I18n.translate('Aportes mensuales')}<span id="projection-monthly-total" class="small-label sensitive"></span></summary><p class="subtle">USD / ${I18n.translate('mes')}</p><div class="projection-assets">${assets.filter(asset => !asset.fixed).map((asset, index) => `<label class="projection-row" for="projection-contribution-${index}"><span class="projection-asset"><strong>${escapeHTML(I18n.translate(asset.label))}</strong><small>${escapeHTML(I18n.translate(asset.source))}</small></span><input id="projection-contribution-${index}" class="projection-input projection-contribution" data-projection-contribution="${escapeHTML(asset.key)}" type="number" inputmode="decimal" min="0" max="1000000" step="0.01" required value="${hiddenAmounts ? '' : escapeHTML(projectionContributions.get(asset.key) || '0')}" ${hiddenAmounts ? 'disabled' : ''} aria-label="${escapeHTML(I18n.translate('Aporte mensual USD') + ': ' + I18n.translate(asset.label) + ' (' + I18n.translate(asset.source) + ')')}"></label>`).join('')}</div></details>
      <details id="projection-schedule" class="disclosure projection-disclosure"><summary>${I18n.translate('Evoluci\u00f3n anual')}</summary><div id="projection-table"></div></details>
      <details class="disclosure projection-assumptions"><summary>${I18n.translate('Supuestos')}</summary><p class="subtle">${I18n.translate('Tasas efectivas anuales constantes. Aportes en USD al final de cada mes, con tasa mensual equivalente. Cambio constante; sin impuestos, comisiones ni inflaci\u00f3n adicionales.')}</p><p class="subtle">${I18n.translate('La variaci\u00f3n suma y resta puntos porcentuales a cada tasa: 10% \u00b1 3 pp representa 7%, 10% y 13%. M\u00ednimo -100%. Son escenarios, no probabilidades ni pron\u00f3sticos.')}</p><p class="subtle">${I18n.translate('Restas de cuenta repartidas entre sus activos; las restantes, entre los saldos positivos seleccionados. Tasas y aportes son supuestos temporales, sin modificar tus cuentas.')}</p></details>`;
    select('#projection-years').addEventListener('input', event => {
      if (event.target.validity.valid && event.target.value !== '') {
        projectionYears = Number(event.target.value);
        select('#projection-horizon').value = String(projectionYears);
      }
      projectionSelectedYear = null;
      renderScenario();
    });
    select('#projection-horizon').addEventListener('input', event => {
      projectionYears = Number(event.target.value);
      select('#projection-years').value = String(projectionYears);
      projectionSelectedYear = null;
      renderScenario();
    });
    select('#projection-rate-mode').addEventListener('change', event => {
      projectionUseGeneralRate = event.target.checked;
      select('#projection-general-row').hidden = !projectionUseGeneralRate;
      select('#projection-general').disabled = !projectionUseGeneralRate;
      select('#projection-individual-rates').hidden = projectionUseGeneralRate;
      all('[data-projection-rate]').forEach(input => { input.disabled = projectionUseGeneralRate || input.dataset.fixed === 'true'; });
      projectionSelectedYear = null;
      renderScenario();
    });
    for (const id of ['projection-general', 'projection-variation']) {
      select(`#${id}`).addEventListener('input', event => {
        if (event.target.validity.valid && event.target.value !== '') {
          if (id === 'projection-general') projectionGeneralRate = Number(event.target.value).toFixed(2);
          else projectionVariation = Number(event.target.value).toFixed(2);
        }
        projectionSelectedYear = null;
        renderScenario();
      });
    }
    all('[data-projection-rate]').forEach(input => input.addEventListener('input', () => {
      if (input.validity.valid && input.value !== '') projectionRates.set(input.dataset.projectionRate, Number(input.value).toFixed(2));
      projectionSelectedYear = null;
      renderScenario();
    }));
    all('[data-projection-contribution]').forEach(input => input.addEventListener('input', () => {
      if (input.validity.valid && input.value !== '') projectionContributions.set(input.dataset.projectionContribution, Number(input.value).toFixed(2));
      projectionSelectedYear = null;
      renderScenario();
    }));
    bindProjectionInputs();
    projectionSelectedYear = null;
    bindProjectionChart();
    renderScenario();
    icons();
    projectionResize.observe(select('#projection-chart'));
  }
  if (model?.total.fx?.state === 'stale') body.insertAdjacentHTML('beforeend', `<p class="subtle perspective-note">${I18n.translate('Referencia de cambio desactualizada.')}</p>`);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) body.animate([{opacity: .5}, {opacity: 1}], {duration: 180, easing: 'ease-out'});
}
function renderPayroll() {
  const payroll = snapshot.payroll;
  select('#payroll-section').hidden = !payroll?.configured;
  select('#salary-setting').hidden = !payroll?.configured || !!payroll?.payroll_calendar_editable;
  select('#benefits-setting').hidden = !payroll?.configured;
  select('#benefits-setting').disabled = !payroll?.benefits_editable || (Portal.enabled && !snapshot.remote_editing?.enabled);
  select('#estimated-net-worth').hidden = !payroll?.configured || currency !== 'CRC';
  if (!payroll?.configured) return;
  select('#estimated-net-worth').innerHTML = `<span class="small-label">Incluyendo proyecci\u00f3n de planilla</span><strong class="sensitive">${snapshot.estimated_total_crc == null ? 'Pendiente de conciliaci\u00f3n' : money(snapshot.estimated_total_crc, 'CRC')}</strong>`;
  select('#salary-value').innerHTML = money(payroll.monthly_salary, 'CRC');
  select('#benefits-setting .setting-label').firstChild.textContent = I18n.translate(payroll.payroll_calendar_editable ? 'Empleo y beneficios' : 'ESPP y asociaci\u00f3n');
  select('#benefits-value').textContent = `ESPP ${payrollRate('espp')} \u00b7 ${I18n.translate('Personal')} ${payrollRate('personal')} \u00b7 ${I18n.translate('Patronal')} ${payrollRate('employer')}`;
  if (payroll.employment_active === false) select('#benefits-value').textContent = I18n.translate('Sin empleo activo');
  else if (payroll.scheduled_changes?.some(item => item.operation === 'end_employment')) select('#benefits-value').textContent = I18n.translate('Salida programada');
  const value = (id, crc) => {
    if (currency !== 'TOTAL') return money(crc, 'CRC');
    const items = selectedTotal().items.filter(row => id === 'payroll-association' ? row.source === 'asociacion' : row.id === id);
    if (!items.length) return 'Excluido';
    return items.every(item => item.usd_value != null) ? money(decimalString(items.reduce((sum, item) => sum + decimal(item.usd_value), 0n)), 'USD') : '\u2014';
  };
  select('#payroll-unit').textContent = currency === 'TOTAL' ? 'USD' : 'CRC';
  select('#payroll-list').innerHTML = `<button class="adjustment-row" data-payroll="espp">${icon('briefcase-business')}<span>ESPP<small>${payroll.espp.next_purchase_on ? `${I18n.translate('Compra')} ${escapeHTML(dateLabel(payroll.espp.next_purchase_on, true))}` : I18n.translate('Compras desactivadas')}</small></span><strong class="sensitive">${value('payroll-espp', payroll.espp.estimated_accumulated_crc)}</strong>${icon('chevron-right')}</button><button class="adjustment-row" data-payroll="association">${icon('building-2')}<span>${I18n.translate('Asociaci\u00f3n')}<small>${I18n.translate('Proyecci\u00f3n al')} ${escapeHTML(dateLabel(payroll.as_of))}</small></span><strong class="sensitive">${value('payroll-association', payroll.association.estimated_total)}</strong>${icon('chevron-right')}</button>${payroll.espp.pending_transfers.length ? `<p class="form-error">${payroll.espp.pending_transfers.length} compra(s) ESPP en tr\u00e1nsito, pendiente(s) de conciliar con IBKR.</p>` : ''}`;
}
function payrollRate(key) {
  const value = (snapshot.payroll.rates || {espp: '15', personal: '5', employer: '5.33'})[key];
  const trimmed = String(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return (I18n.locale.startsWith('en') ? trimmed : trimmed.replace('.', ',')) + '%';
}
function employmentDate(value, offset) {
  const day = new Date(`${value}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}
function renderEmploymentExit(payroll, exit) {
  const translate = I18n.translate;
  const form = select('#benefits-form');
  const requested = select('#benefit-date').min;
  if (exit) form.hidden = true;
  form.insertAdjacentHTML(exit ? 'beforebegin' : 'afterend', `<details class="employment-group" ${exit ? 'open' : ''}>
    <summary>${translate(exit ? 'Salida programada' : 'Finalizar empleo')}</summary>
    <form id="employment-exit" class="adjustment-form">
      <label>${translate('\u00daltimo d\u00eda trabajado')}<input id="employment-last-day" type="date" required min="${requested}" ${exit ? `disabled value="${employmentDate(exit.effective_on, -1)}"` : ''}></label>
      <p class="subtle" id="employment-stop-date" aria-live="polite"></p>
      <p class="subtle">${translate('Se conservan los saldos de ESPP y asociaci\u00f3n. No se registra una liquidaci\u00f3n.')}</p>
      <p role="alert" class="form-error" hidden></p>
      <button class="text-action" type="submit">${translate(exit ? 'Cancelar salida' : 'Confirmar fin de empleo')}</button>
    </form></details>`);
  const lastDay = select('#employment-last-day');
  const update = () => {
    select('#employment-stop-date').textContent = lastDay.value ? `${translate('Sin pagos previstos, aportes ni compras ESPP desde')} ${dateLabel(employmentDate(lastDay.value, 1), true)}` : '';
  };
  lastDay.addEventListener('input', update);
  update();
  select('#employment-exit').addEventListener('submit', async event => {
    event.preventDefault();
    if (savingSalary) return;
    const button = event.currentTarget.querySelector('button');
    const error = event.currentTarget.querySelector('[role=alert]');
    savingSalary = button.disabled = true;
    try {
      await saveBenefitsChange({operation: exit ? 'cancel' : 'end_employment', revision: payroll.revision,
        requested_on: requested, effective_on: exit ? exit.effective_on : employmentDate(lastDay.value, 1)});
    } catch (reason) { error.hidden = false; error.textContent = reason.message; }
    finally { savingSalary = button.disabled = false; }
  });
}
function renderPreviousBenefits(payroll) {
  const previous = payroll.previous_benefits;
  const translate = I18n.translate;
  const fields = [['espp', 'ESPP'], ['personal', 'Ahorro personal'], ['employer', 'Aporte patronal']];
  const requested = select('#benefit-date').min;
  select('#benefits-form').insertAdjacentHTML('afterend', `<details class="employment-group" id="previous-benefits">
    <summary>${translate('Saldos del empleo anterior')}</summary>
    <form class="adjustment-form">
      <p class="subtle">${translate('Indica lo que queda por recibir, no el dinero depositado.')}</p>
      ${fields.map(([key, label]) => `<label>${translate(label)} (CRC)<input id="previous-${key}" inputmode="decimal" autocomplete="off" required pattern="[0-9]+([.,][0-9]{1,2})?" value="${escapeHTML(previous[key])}"></label>`).join('')}
      <p role="alert" class="form-error" hidden></p>
      <button type="submit" class="text-action">${translate('Guardar saldos pendientes')}</button>
    </form></details>`);
  select('#previous-benefits form').addEventListener('submit', async event => {
    event.preventDefault();
    if (savingSalary) return;
    const button = event.currentTarget.querySelector('button');
    const error = event.currentTarget.querySelector('[role=alert]');
    savingSalary = button.disabled = true;
    try {
      const amounts = Object.fromEntries(fields.map(([key]) => [key, select(`#previous-${key}`).value.trim().replace(',', '.')]));
      await saveBenefitsChange({operation: 'settle_previous', revision: payroll.revision, requested_on: requested, effective_on: requested, ...amounts});
    } catch (reason) { error.hidden = false; error.textContent = reason.message; }
    finally { savingSalary = button.disabled = false; }
  });
}
function renderBenefitsForm() {
  renderLegacyBenefitsForm();
  const payroll = snapshot.payroll;
  if (!payroll.payroll_calendar_editable) return;
  const scheduled = payroll.scheduled_changes?.find(item => item.effective_on === currentDetail?.id);
  const exit = payroll.scheduled_changes?.find(item => item.operation === 'end_employment');
  const paused = payroll.employment_active === false;
  select('#detail-title').textContent = I18n.translate('Empleo y beneficios');
  if (exit && !scheduled) {
    renderEmploymentExit(payroll, exit);
    for (const item of payroll.scheduled_changes.filter(item => item !== exit)) {
      const button = document.createElement('button');
      button.className = 'setting-row';
      button.textContent = dateLabel(item.effective_on, true);
      button.addEventListener('click', () => openDetail('benefits', item.effective_on));
      select('#detail-content').append(button);
    }
    return;
  }
  if (payroll.previous_benefits && !scheduled) renderPreviousBenefits(payroll);
  if (payroll.employment_transition_editable && !paused && !payroll.previous_benefits && !payroll.scheduled_changes?.length) renderEmploymentExit(payroll, null);
  const values = scheduled || {...payroll.rates, monthly_salary: payroll.monthly_salary, employer_name: payroll.employer,
    pay_schedule: payroll.pay_schedule, espp_calendar: payroll.espp_calendar};
  const translate = value => I18n.translate(value);
  const schedule = values.pay_schedule;
  const calendar = values.espp_calendar;
  const form = select('#benefits-form');
  select('#detail-title').textContent = translate('Empleo y beneficios');
  select('#detail-eyebrow').textContent = translate(scheduled ? 'Cambio programado' : 'Configuraci\u00f3n actual');
  const days = selected => Array.from({length: 31}, (_, index) => `<option value="${index + 1}" ${selected === index + 1 ? 'selected' : ''}>${index === 30 ? translate('\u00daltimo d\u00eda del mes') : index + 1}</option>`).join('');
  form.insertAdjacentHTML('afterbegin', `<fieldset class="employment-group"><legend>${translate('Empleo')}</legend><label>${translate('Empresa (opcional)')}<input id="employment-name" maxlength="80" autocomplete="organization" value="${escapeHTML(values.employer_name || '')}"></label><label>${translate('Salario bruto mensual (CRC)')}<input id="employment-salary" required inputmode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" value="${escapeHTML(values.monthly_salary)}"></label><label>${translate('Frecuencia de pago')}<select id="employment-frequency"><option value="semimonthly" ${schedule.frequency === 'semimonthly' ? 'selected' : ''}>${translate('Dos veces al mes')}</option><option value="monthly" ${schedule.frequency === 'monthly' ? 'selected' : ''}>${translate('Mensual')}</option></select></label><label id="employment-day-label">${translate('D\u00eda de pago')}<select id="employment-day">${days(schedule.day)}</select></label><p id="employment-schedule-note" class="subtle"></p></fieldset>`);
  const effective = select('#benefit-date').closest('label');
  select('#employment-day-label').insertAdjacentHTML('beforebegin', `<label id="employment-first-label">${translate('Primer pago del mes')}<select id="employment-first-day">${days(schedule.first_day || 15)}</select></label>`);
  select('.employment-group').append(effective);
  const rates = document.createElement('fieldset');
  rates.className = 'employment-group';
  rates.innerHTML = `<legend>${translate('Aportes')}</legend><label class="benefits-toggle"><span>${translate('Participar en ESPP')}</span><input id="employment-espp-enabled" type="checkbox" ${calendar.enabled || decimal(values.espp) > 0n ? 'checked' : ''}></label><label class="benefits-toggle"><span>${translate('Participar en asociaci\u00f3n')}</span><input id="employment-association-enabled" type="checkbox" ${decimal(values.personal) > 0n || decimal(values.employer) > 0n ? 'checked' : ''}></label>`;
  for (const key of ['espp', 'personal', 'employer']) rates.append(select(`#benefit-${key}`).closest('label'));
  effective.parentElement.after(rates);
  const months = Array.from({length: 12}, (_, index) => `<label class="benefits-toggle"><span>${new Intl.DateTimeFormat(I18n.locale, {month: 'short', timeZone: 'UTC'}).format(new Date(Date.UTC(2026, index, 1)))}</span><input type="checkbox" data-espp-month="${index + 1}" ${calendar.months.includes(index + 1) ? 'checked' : ''}></label>`).join('');
  rates.insertAdjacentHTML('afterend', `<details id="employment-purchases" class="employment-group"><summary>${translate('Calendario de compras ESPP')}</summary><div class="employment-months">${months}</div><label>${translate('D\u00eda de compra')}<select id="employment-purchase-day">${days(calendar.day)}</select></label></details>`);
  const notes = [...form.querySelectorAll(':scope > p.subtle')];
  if (notes[0]) notes[0].textContent = translate('Sin nuevos aportes al desactivar un beneficio. Los saldos acumulados se conservan.');
  if (notes.at(-1)) notes.at(-1).textContent = translate('Los aportes se estiman por pago, sin prorrateo de meses parciales ni ajustes por feriados.');
  const updateSchedule = () => {
    const monthly = select('#employment-frequency').value === 'monthly';
    select('#employment-first-label').hidden = monthly;
    select('#employment-first-day').disabled = monthly;
    select('#employment-schedule-note').textContent = translate(monthly ? 'En meses m\u00e1s cortos se usa el \u00faltimo d\u00eda.' : 'El primer pago debe ser anterior al segundo y al d\u00eda 28.');
  };
  const updateBenefits = () => {
    const espp = select('#employment-espp-enabled').checked;
    const association = select('#employment-association-enabled').checked;
    select('#benefit-espp').disabled = !espp;
    select('#benefit-personal').disabled = select('#benefit-employer').disabled = !association;
    for (const key of ['espp', 'personal', 'employer']) {
      const input = select(`#benefit-${key}`);
      input.closest('label').hidden = input.disabled;
    }
    select('#employment-purchases').hidden = !espp;
  };
  select('#employment-frequency').addEventListener('change', updateSchedule);
  select('#employment-espp-enabled').addEventListener('change', updateBenefits);
  select('#employment-association-enabled').addEventListener('change', updateBenefits);
  updateSchedule(); updateBenefits();
  if (paused) {
    for (const key of ['espp', 'association']) select(`#benefit-${key}-correct`).closest('label').hidden = true;
  }
  if (paused && !scheduled) {
    select('#detail-eyebrow').textContent = translate('Sin empleo activo');
    select('.employment-group legend').textContent = translate('Nuevo empleo');
    select('#employment-name').value = select('#employment-salary').value = '';
    if (payroll.scheduled_changes?.length) form.hidden = true;
    form.querySelector('button[type=submit]').textContent = translate('Guardar nuevo empleo');
    if (notes[0]) notes[0].textContent = translate('Puedes activar cada beneficio cuando te confirmen la fecha.');
  }
  if (scheduled?.espp_balance != null) {
    select('#benefit-espp-correct').checked = true;
    select('#benefit-espp-correct').dispatchEvent(new Event('change'));
    select('#benefit-espp-balance').value = scheduled.espp_balance;
  }
  if (scheduled?.association) {
    select('#benefit-association-correct').checked = true;
    select('#benefit-association-correct').dispatchEvent(new Event('change'));
    select('#benefit-personal-balance').value = scheduled.association.personal;
    select('#benefit-employer-balance').value = scheduled.association.employer;
  }
  const changes = payroll.scheduled_changes || [];
  if (changes.length) {
    form.insertAdjacentHTML('beforebegin', `<section class="employment-scheduled"><h3>${translate('Cambios programados')}</h3>${changes.filter(item => item !== exit).map(item => `<button type="button" class="setting-row" data-employment-edit="${item.effective_on}"><span>${escapeHTML(dateLabel(item.effective_on, true))}<small>${escapeHTML(item.employer_name || translate('Empleo y beneficios'))}</small></span>${icon('chevron-right')}</button>`).join('')}${scheduled ? `<button type="button" id="employment-cancel" class="text-action">${translate('Cancelar este cambio')}</button><div id="employment-cancel-confirm" hidden><p>${translate('Se conservar\u00e1 la configuraci\u00f3n anterior.')} ${escapeHTML(dateLabel(scheduled.effective_on, true))}</p><button type="button" id="employment-cancel-apply" class="text-action">${translate('Confirmar cancelaci\u00f3n')}</button></div>` : ''}</section>`);
    all('[data-employment-edit]').forEach(button => button.addEventListener('click', () => { if (!savingSalary) openDetail('benefits', button.dataset.employmentEdit); }));
    select('#employment-cancel')?.addEventListener('click', () => { select('#employment-cancel-confirm').hidden = false; });
    select('#employment-cancel-apply')?.addEventListener('click', async () => {
      if (savingSalary) return;
      savingSalary = true;
      try {
        await saveBenefitsChange({operation: 'cancel', revision: payroll.revision, requested_on: select('#benefit-date').min, effective_on: scheduled.effective_on});
      } catch (error) { select('#benefits-error').hidden = false; select('#benefits-error').textContent = error.message; }
      finally { savingSalary = false; }
    });
  }
  icons();
}
async function saveBenefitsChange(change) {
  if (Portal.enabled) { await queueRemoteChange('benefits', change); return; }
  const response = await fetch('/api/payroll/benefits', {method: 'POST', headers: {'X-DEX-Client': 'pwa', 'Content-Type': 'application/json'}, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(12000), body: JSON.stringify(change)});
  if (!response.ok) throw new Error(I18n.translate(response.status === 409 ? 'La planilla cambi\u00f3. Cierra y actualiza antes de editar.' : 'No se pudo guardar. Revisa fechas, porcentajes e importes.'));
  const data = await response.json(); validateSnapshot(data); snapshot = data;
  closeSheet(); currentDetail = null; render(); showToast(I18n.translate('Configuraci\u00f3n de aportes guardada'));
}
function renderLegacyBenefitsForm() {
  const payroll = snapshot.payroll;
  const revision = payroll.revision;
  const requested = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Costa_Rica', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
  const scheduled = payroll.payroll_calendar_editable ? payroll.scheduled_changes?.find(item => item.effective_on === currentDetail?.id) : payroll.scheduled_benefits;
  const rates = scheduled || payroll.rates;
  select('#detail-eyebrow').textContent = I18n.translate('APORTES');
  const fields = [['espp', 'ESPP'], ['personal', 'Asociaci\u00f3n personal'], ['employer', 'Asociaci\u00f3n patronal']].map(([key, label]) => `<label>${I18n.translate(label)} (%)<input id="benefit-${key}" required inputmode="decimal" autocomplete="off" pattern="[0-9]+([.,][0-9]{1,4})?" value="${escapeHTML(rates[key])}"></label>`).join('');
  select('#detail-content').innerHTML = `<h2 id="detail-title">${I18n.translate('ESPP y asociaci\u00f3n')}</h2><form id="benefits-form" class="adjustment-form">${fields}<label>${I18n.translate('Vigente desde')}<input id="benefit-date" type="date" required min="${requested}" value="${scheduled?.effective_on >= requested ? scheduled.effective_on : requested}"></label><p class="subtle">${I18n.translate('0 %: sin nuevos aportes. Quincenas: 15 y fin de mes.')}</p><label class="benefits-toggle"><span>${I18n.translate('Corregir saldo ESPP')}</span><input id="benefit-espp-correct" type="checkbox" aria-controls="benefit-espp-fields"></label><div id="benefit-espp-fields" hidden><label>${I18n.translate('Acumulado ESPP al corte (CRC)')}<input id="benefit-espp-balance" disabled required inputmode="decimal" autocomplete="off" pattern="[0-9]+([.,][0-9]{1,2})?"></label></div><label class="benefits-toggle"><span>${I18n.translate('Corregir saldos de asociaci\u00f3n')}</span><input id="benefit-association-correct" type="checkbox" aria-controls="benefit-association-fields"></label><div id="benefit-association-fields" hidden><label>${I18n.translate('Ahorro personal al corte (CRC)')}<input id="benefit-personal-balance" disabled required inputmode="decimal" autocomplete="off" pattern="[0-9]+([.,][0-9]{1,2})?"></label><label>${I18n.translate('Aporte patronal al corte (CRC)')}<input id="benefit-employer-balance" disabled required inputmode="decimal" autocomplete="off" pattern="[0-9]+([.,][0-9]{1,2})?"></label></div><p id="benefit-balance-note" class="subtle" hidden>${I18n.translate('Corte al cierre de la fecha elegida, incluida su quincena. Los saldos sustituyen la estimaci\u00f3n; no son aportes adicionales.')}</p><p class="subtle">${I18n.translate('ESPP conserva el calendario de compras: 19 de febrero y 19 de agosto.')}</p><p id="benefits-error" class="form-error" role="alert" hidden></p><div class="form-actions"><button class="primary-action" type="submit">${icon('check')}${I18n.translate('Guardar')}</button></div></form>`;
  for (const key of ['espp', 'association']) select(`#benefit-${key}-correct`).addEventListener('change', event => {
    select(`#benefit-${key}-fields`).hidden = !event.target.checked;
    all(`#benefit-${key}-fields input`).forEach(input => { input.disabled = !event.target.checked; });
    select('#benefit-balance-note').hidden = !select('#benefit-espp-correct').checked && !select('#benefit-association-correct').checked;
  });
  select('#benefits-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (savingSalary) return;
    savingSalary = true;
    select('#benefits-form button').disabled = true;
    select('#benefits-error').hidden = true;
    const value = id => select(id).value.trim().replace(',', '.');
    try {
      const change = {revision, requested_on: requested, effective_on: value('#benefit-date'), espp: value('#benefit-espp'), personal: value('#benefit-personal'), employer: value('#benefit-employer')};
      if (payroll.payroll_calendar_editable) {
        change.monthly_salary = value('#employment-salary');
        if (decimal(change.monthly_salary) <= 0n) throw new Error(I18n.translate('El salario debe ser positivo.'));
        change.employer_name = value('#employment-name');
        const monthly = value('#employment-frequency') === 'monthly';
        change.pay_schedule = {frequency: monthly ? 'monthly' : 'semimonthly', day: Number(value('#employment-day'))};
        if (!monthly) {
          change.pay_schedule.first_day = Number(value('#employment-first-day'));
          if (change.pay_schedule.first_day >= Math.min(change.pay_schedule.day, 28)) throw new Error(I18n.translate('Revisa el orden de los d\u00edas de pago.'));
        }
        const espp = select('#employment-espp-enabled').checked;
        const months = all('[data-espp-month]:checked').map(input => Number(input.dataset.esppMonth));
        if (espp && !months.length) throw new Error(I18n.translate('Selecciona al menos un mes de compra.'));
        change.espp_calendar = {enabled: espp, months: months.length ? months : [2, 8], day: Number(value('#employment-purchase-day'))};
        if (!espp) change.espp = '0';
        if (!select('#employment-association-enabled').checked) change.personal = change.employer = '0';
        if (scheduled) change.replace_effective_on = scheduled.effective_on;
      }
      if (['espp', 'personal', 'employer'].some(key => decimal(change[key]) < 0n || decimal(change[key]) > decimal('100'))) throw new Error(I18n.translate('Los porcentajes deben estar entre 0 y 100.'));
      if (select('#benefit-espp-correct').checked) change.espp_balance = value('#benefit-espp-balance');
      if (select('#benefit-association-correct').checked) change.association = {personal: value('#benefit-personal-balance'), employer: value('#benefit-employer-balance')};
      await saveBenefitsChange(change);
    } catch (error) { if (select('#benefits-error')) { select('#benefits-error').hidden = false; select('#benefits-error').textContent = error.message; } }
    finally { savingSalary = false; if (select('#benefits-form button')) select('#benefits-form button').disabled = false; }
  });
}
function renderPayrollDetail(kind) {
  const payroll = snapshot.payroll;
  select('#detail-eyebrow').textContent = 'PLANILLA \u00b7 CRC';
  if (kind === 'association') {
    const association = payroll.association;
    select('#detail-content').innerHTML = `<h2 id="detail-title">Asociaci\u00f3n</h2><p class="coverage-text">Saldo registrado al ${escapeHTML(dateLabel(association.confirmed_as_of, true))}</p>${line('Ahorro personal', money(association.confirmed_personal, 'CRC'))}${line('Aporte patronal', money(association.confirmed_employer, 'CRC'))}<div class="detail-block"><h3>Por quincena</h3>${line(`${I18n.translate('Personal')} \u00b7 ${escapeHTML(payrollRate('personal'))}`, money(payroll.per_payday.personal, 'CRC'))}${line(`${I18n.translate('Patronal')} \u00b7 ${escapeHTML(payrollRate('employer'))}`, money(payroll.per_payday.employer, 'CRC'))}</div><div class="detail-block"><h3>Proyectado a hoy</h3>${line('Personal', money(association.estimated_personal, 'CRC'))}${line('Patronal', money(association.estimated_employer, 'CRC'))}${line('Total', money(association.estimated_total, 'CRC'))}</div><p class="detail-callout">Sin intereses, retiros ni rendimientos estimados. Disponibilidad del aporte patronal por confirmar.</p>`;
  } else {
    const espp = payroll.espp;
    select('#detail-content').innerHTML = `<h2 id="detail-title">ESPP</h2><p class="small-label">Acumulado estimado del ciclo</p><p class="detail-balance">${money(espp.estimated_accumulated_crc, 'CRC')}</p>${line(`${I18n.translate('Por quincena')} \u00b7 ${escapeHTML(payrollRate('espp'))}`, money(payroll.per_payday.espp, 'CRC'))}${line('Pr\u00f3xima compra', escapeHTML(dateLabel(espp.next_purchase_on, true)))}${line('Compras anuales', '19 febrero \u00b7 19 agosto')}<p class="coverage-text">Rebajos los d\u00edas 15 y \u00faltimo de mes. El importe en CRC es una estimaci\u00f3n de planilla, no efectivo confirmado en USD.</p>${espp.pending_transfers.length ? `<div class="detail-block"><h3>En tr\u00e1nsito a IBKR</h3>${espp.pending_transfers.map(item => line(dateLabel(item.purchase_on, true), money(item.amount_crc, 'CRC'))).join('')}</div>` : ''}<p class="detail-callout">En la fecha de compra comienza un ciclo en cero. El anterior queda pendiente de conciliaci\u00f3n: no es un gasto ni se vuelve a sumar a las acciones de IBKR.</p>`;
  }
  const headers = all('#detail-content .detail-block h3');
  if (kind === 'association') {
    if (headers[0]) headers[0].textContent = I18n.translate('Por pago');
    if (headers[1]) headers[1].textContent = `${I18n.translate('Proyecci\u00f3n al')} ${dateLabel(payroll.as_of, true)}`;
  } else {
    const calendar = payroll.espp_calendar || {enabled: true, months: [2, 8], day: 19};
    const rows = all('#detail-content > .detail-line');
    rows[0].firstElementChild.textContent = `${I18n.translate('Por pago')} \u00b7 ${payrollRate('espp')}`;
    rows[1].lastElementChild.textContent = payroll.espp.next_purchase_on ? dateLabel(payroll.espp.next_purchase_on, true) : I18n.translate('Compras desactivadas');
    rows[2].lastElementChild.textContent = calendar.enabled ? calendar.months.map(month => `${calendar.day === 31 ? I18n.translate('Fin de mes') : calendar.day} ${new Intl.DateTimeFormat(I18n.locale, {month: 'short', timeZone: 'UTC'}).format(new Date(Date.UTC(2026, month - 1, 1)))}`).join(' \u00b7 ') : I18n.translate('Compras desactivadas');
    select('#detail-content .coverage-text').textContent = `${I18n.translate('Proyecci\u00f3n al')} ${dateLabel(payroll.as_of, true)}. ${I18n.translate('Estimaci\u00f3n en CRC, no efectivo confirmado en USD.')}`;
    if (!calendar.enabled) select('#detail-content .detail-callout').textContent = I18n.translate('Compras desactivadas. El saldo acumulado se conserva hasta una correcci\u00f3n expl\u00edcita o una compra programada.');
  }
  if (payroll.previous_benefits) {
    const previous = payroll.previous_benefits;
    const remaining = kind === 'association' ? decimal(previous.personal) + decimal(previous.employer) : decimal(previous.espp);
    if (remaining > 0n) select('#detail-content .detail-callout').insertAdjacentHTML('beforebegin',
      line(I18n.translate('Del empleo anterior (incluido)'), money(decimalString(remaining), 'CRC')));
  }
  if (payroll.benefits_editable) select('#detail-content').insertAdjacentHTML('beforeend', `<div class="form-actions"><button id="benefits-edit" class="text-action" type="button" ${Portal.enabled && !snapshot.remote_editing?.enabled ? 'disabled' : ''}>${icon('sliders-horizontal')}${I18n.translate('Configurar aportes')}</button></div>`);
}
function renderSalaryForm() {
  const payroll = snapshot.payroll;
  const revision = payroll.revision;
  select('#detail-eyebrow').textContent = 'PLANILLA';
  select('#detail-content').innerHTML = `<h2 id="detail-title">Salario mensual</h2><form id="salary-form" class="adjustment-form"><label>Salario bruto \u00b7 CRC<input id="salary-amount" required inputmode="decimal" autocomplete="off" pattern="[0-9]+([.,][0-9]{1,2})?" value="${escapeHTML(payroll.scheduled_salary?.monthly_salary || payroll.monthly_salary)}"></label><p class="subtle">Vigente desde la siguiente quincena. Los aportes anteriores se conservan.</p>${payroll.scheduled_salary ? `<p class="subtle">Cambio programado: ${escapeHTML(dateLabel(payroll.scheduled_salary.effective_on, true))}</p>` : ''}${line('ESPP', escapeHTML(payrollRate('espp')))}${line('Asociaci\u00f3n personal', escapeHTML(payrollRate('personal')))}${line('Asociaci\u00f3n patronal', escapeHTML(payrollRate('employer')))}<p id="salary-error" class="form-error" role="alert" hidden></p><div class="form-actions"><button class="primary-action" type="submit">${icon('check')}Guardar</button></div></form>`;
  select('#salary-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (savingSalary) return;
    savingSalary = true;
    select('#salary-form button').disabled = true;
    try {
      if (Portal.enabled) {
        await queueRemoteChange('salary', {monthly_salary: select('#salary-amount').value.trim().replace(',', '.'), revision});
        return;
      }
      const response = await fetch('/api/payroll/salary', {method: 'POST', headers: {'X-DEX-Client': 'pwa', 'Content-Type': 'application/json'}, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(12000), body: JSON.stringify({monthly_salary: select('#salary-amount').value.trim().replace(',', '.'), revision})});
      if (!response.ok) throw new Error(response.status === 409 ? 'El salario cambi\u00f3 en otra vista. Cierra y actualiza.' : 'No se pudo confirmar el cambio. Revisa el importe y actualiza antes de reintentar.');
      const data = await response.json(); validateSnapshot(data); snapshot = data;
      closeSheet(); currentDetail = null; render(); showToast('Salario programado para la siguiente quincena');
    } catch (error) { select('#salary-error').hidden = false; select('#salary-error').textContent = error.message; }
    finally { savingSalary = false; if (select('#salary-form button')) select('#salary-form button').disabled = false; }
  });
}
function renderAdjustments() {
  const items = snapshot.adjustments.filter(item => currency === 'TOTAL' || item.currency === currency);
  select('#adjustment-list').innerHTML = items.length ? items.map(item => `<button class="adjustment-row" data-adjustment="${escapeHTML(item.id)}"><span>${escapeHTML(item.name)}<small>${escapeHTML(item.currency)}${item.account_id ? ' \u00b7 ' + escapeHTML(entity(snapshot.accounts.find(account => account.id === item.account_id)?.source).name) : ''}</small></span><strong class="sensitive">\u2212${money(item.amount, item.currency)}</strong>${icon('chevron-right')}</button>`).join('') : '<p class="subtle">Sin restas en esta moneda.</p>';
  all('#adjustment-list .adjustment-row>span').forEach(node => node.setAttribute('data-no-translate', ''));
}
function accountOptions(denomination, selected) {
  return '<option value="">Sin cuenta espec\u00edfica</option>' + snapshot.accounts.filter(account => account.currency === denomination).map((account, index) => `<option value="${escapeHTML(account.id)}" ${account.id === selected ? 'selected' : ''}>${escapeHTML(entity(account.source).name)} \u00b7 ${escapeHTML(product(account))} \u00b7 ${account.currency} (${index + 1})</option>`).join('');
}
function renderAdjustmentForm(identifier) {
  const item = snapshot.adjustments.find(row => row.id === identifier);
  const denomination = item?.currency || (currency === 'TOTAL' ? 'USD' : currency);
  adjustmentRevision = snapshot.adjustments_revision;
  select('#detail-eyebrow').textContent = 'PATRIMONIO';
  select('#detail-content').innerHTML = `<h2 id="detail-title">${item ? 'Editar resta' : 'Restar del patrimonio'}</h2><form id="adjustment-form" class="adjustment-form"><label>Nombre<input id="adjustment-name" maxlength="80" required autocomplete="off" placeholder="Dinero de pap\u00e1" value="${escapeHTML(item?.name || '')}"></label><div class="form-columns"><label>Importe<input id="adjustment-amount" inputmode="decimal" required autocomplete="off" placeholder="0.00" pattern="[0-9]+([.,][0-9]{1,2})?" value="${escapeHTML(item?.amount || '')}"></label><label>Moneda<select id="adjustment-currency"><option ${denomination === 'USD' ? 'selected' : ''}>USD</option><option ${denomination === 'CRC' ? 'selected' : ''}>CRC</option></select></label></div><label>Cuenta<select id="adjustment-account">${accountOptions(denomination, item?.account_id)}</select></label><p class="subtle">Resta fija al patrimonio. El saldo del banco no cambia.</p><p id="adjustment-error" class="form-error" role="alert" hidden></p><div class="form-actions">${item ? `<button type="button" class="icon-button danger" id="adjustment-delete" title="Eliminar resta" aria-label="Eliminar resta">${icon('trash-2')}</button>` : ''}<button class="primary-action" type="submit">${icon('check')}Guardar</button></div>${item ? '<div id="delete-confirmation" hidden><p>\u00bfEliminar esta resta del patrimonio?</p><div class="form-actions"><button type="button" class="text-action" id="delete-cancel">Cancelar</button><button type="button" class="primary-action danger" id="delete-confirm">Eliminar resta</button></div></div>' : ''}</form>`;
  select('#adjustment-amount').setAttribute('pattern', '(?:-|\u2212)?[0-9]+([.,][0-9]{1,2})?');
  select('#adjustment-form .subtle').textContent = 'Resta activa hasta que la elimines, incluso cuando cambie el saldo del banco.';
  select('#adjustment-currency').addEventListener('change', event => { select('#adjustment-account').innerHTML = accountOptions(event.target.value); });
  select('#adjustment-form').addEventListener('submit', event => {
    event.preventDefault();
    saveAdjustment({operation: 'save', ...(item ? {id: item.id} : {}), name: select('#adjustment-name').value.trim(), amount: select('#adjustment-amount').value.trim().replace(/^[-\u2212]/, '').replace(',', '.'), currency: select('#adjustment-currency').value, account_id: select('#adjustment-account').value || null});
  });
  if (item) {
    select('#adjustment-delete').addEventListener('click', () => { select('#delete-confirmation').hidden = false; });
    select('#delete-cancel').addEventListener('click', () => { select('#delete-confirmation').hidden = true; });
    select('#delete-confirm').addEventListener('click', () => saveAdjustment({operation: 'delete', id: item.id}));
  }
}
async function saveAdjustment(change) {
  if (savingAdjustment) return;
  savingAdjustment = true;
  all('#adjustment-form button').forEach(button => { button.disabled = true; });
  select('#adjustment-error').hidden = true;
  try {
    if (Portal.enabled) { await queueRemoteChange('adjustment', {...change, revision: adjustmentRevision}); return; }
    const response = await fetch('/api/adjustments', {method: 'POST', headers: {'X-DEX-Client': 'pwa', 'Content-Type': 'application/json'}, credentials: 'same-origin', cache: 'no-store', body: JSON.stringify({...change, revision: adjustmentRevision}), signal: AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error(response.status === 409 ? 'Este ajuste cambi\u00f3 en otra vista. Cierra y actualiza antes de editar.' : response.status === 400 ? 'Revisa nombre, importe positivo y moneda de la cuenta.' : 'No se pudo confirmar el guardado. Actualiza antes de volver a intentarlo.');
    const data = await response.json();
    validateSnapshot(data);
    snapshot = data;
    closeSheet();
    currentDetail = null;
    render();
    showToast(change.operation === 'delete' ? 'Resta eliminada' : 'Resta guardada');
  } catch (error) {
    if (select('#adjustment-error')) { select('#adjustment-error').textContent = error.message; select('#adjustment-error').hidden = false; }
  } finally { savingAdjustment = false; all('#adjustment-form button').forEach(button => { button.disabled = false; }); }
}
function renderDetail(detail) {
  const container = select('#detail-content');
  if (detail.kind === 'expense') {
    DexExpenses.detail(detail.id);
  } else if (detail.kind === 'perspective') {
    renderPerspective();
  } else if (detail.kind === 'fire') {
    DexFire.form();
  } else if (detail.kind === 'planning') {
    DexPlan.form(detail.id);
  } else if (detail.kind === 'composition') {
    renderComposition();
  } else if (detail.kind === 'allocation') {
    const entry = allocationModel.find(item => item.name === detail.id);
    if (!entry) { closeDetail(); return; }
    const denomination = currency === 'TOTAL' ? 'USD' : currency;
    select('#detail-eyebrow').textContent = I18n.translate('Distribuci\u00f3n');
    container.innerHTML = `<h2 id="detail-title">${escapeHTML(allocationLabel(entry.name))}</h2><p class="detail-balance sensitive">${money(decimalString(entry.value),denomination)}</p><div class="detail-block">${entry.components.map(component => line(escapeHTML(I18n.translate(component.label)),money(decimalString(component.value),denomination))).join('')}</div><p class="detail-callout">${I18n.translate('Saldos antes de restas. Las posiciones ya forman parte del patrimonio; no se suman de nuevo.')}</p>`;
  } else if (detail.kind === 'crypto') {
    const position = snapshot.accounts.filter(account => account.source === 'binance').flatMap(account => account.positions || []).find(item => item.symbol === detail.id);
    select('#detail-eyebrow').textContent = 'BINANCE';
    container.innerHTML = `<h2 id="detail-title" data-no-translate>${escapeHTML(detail.id)}</h2>${position ? `<p class="detail-balance sensitive">${money(position.market_value, 'USD')}</p>${line('Cantidad', hiddenAmounts ? '\u2022\u2022\u2022\u2022' : escapeHTML(position.quantity))}${line('Precio USD', money(position.mark_price, 'USD'))}${Object.entries(position.products || {}).map(([name, quantity]) => line({spot: 'Spot', flexible: 'Earn Flexible', locked: 'Earn Locked', funding: 'Funding'}[name], hiddenAmounts ? '\u2022\u2022\u2022\u2022' : escapeHTML(quantity))).join('')}${line('Captura', escapeHTML(snapshot.crypto?.captured_at ? new Intl.DateTimeFormat(I18n.locale, {dateStyle:'medium', timeStyle:'short'}).format(new Date(snapshot.crypto.captured_at)) : dateLabel(position.as_of)))}${line('Precio consultado', escapeHTML(snapshot.crypto?.priced_at ? new Intl.DateTimeFormat(I18n.locale, {dateStyle:'medium', timeStyle:'short'}).format(new Date(snapshot.crypto.priced_at)) : '\u2014'))}<p class="detail-callout">${I18n.translate('Valor incluido una vez en Binance. Sin costo de compra ni rentabilidad calculada.')}</p>` : `<p class="coverage-text">${I18n.translate('Pendiente de captura. Actualiza el script del iPhone para incluir los tres activos.')}</p>`}`;
  } else if (detail.kind === 'performance') {
    select('#detail-eyebrow').textContent = 'RENDIMIENTO';
    container.innerHTML = `<h2 id="detail-title">Sobre las ganancias</h2><p class="coverage-text">Valor de tus posiciones abiertas menos lo que costaron, seg\u00fan el \u00faltimo informe de IBKR. Son ganancias o p\u00e9rdidas que a\u00fan no se han realizado vendiendo.</p>${line('Precio', 'Importe por acci\u00f3n')}${line('Valor', 'Importe total de la posici\u00f3n')}${line('Porcentaje', 'Ganancia dividida entre costo')}<p class="detail-callout">No incluye ventas anteriores ni dividendos. Los precios corresponden a la fecha del informe, no a cotizaciones en vivo. BTC sigue pendiente de datos reales.</p>`;
  } else if (detail.kind === 'salary') {
    renderSalaryForm();
  } else if (detail.kind === 'benefits') {
    renderBenefitsForm();
  } else if (detail.kind === 'payroll') {
    renderPayrollDetail(detail.id);
  } else if (detail.kind === 'adjustment') {
    renderAdjustmentForm(detail.id);
  } else if (detail.kind === 'account') {
    const account = snapshot.accounts.find(item => item.id === detail.id);
    if (!account) { closeDetail(); return; }
    select('#detail-eyebrow').textContent = 'CUENTA';
    const componentNames = {stock_value: 'Posiciones', cash: 'Efectivo', interest_accruals: 'Intereses devengados', dividend_accruals: 'Dividendos devengados'};
    container.innerHTML = `<div class="sheet-title" data-source="${escapeHTML(account.source)}">${entityIcon(account.source)}<div><h2 id="detail-title">${escapeHTML(entity(account.source).name)}</h2><p class="subtle">${escapeHTML(product(account))} &middot; ${escapeHTML(account.currency)}</p></div></div><p class="small-label">Saldo al corte</p><p class="detail-balance sensitive">${money(account.balance, account.currency)}</p><p class="subtle">${escapeHTML(dateLabel(account.as_of, true))}</p><div class="detail-block">${line('Disponibilidad', escapeHTML(availability[account.availability] || 'Por confirmar'))}${line('Valoraci\u00f3n', 'Estado de cuenta')}${line('Cotizaci\u00f3n en vivo', 'No aplicada')}</div>${account.components ? `<div class="detail-block"><h3>Composici\u00f3n del saldo</h3>${Object.entries(componentNames).filter(([key]) => account.components[key] != null).map(([key, label]) => line(label, money(account.components[key], account.currency))).join('')}</div>` : ''}${account.positions?.length ? `<div class="detail-block"><h3>Posiciones <span class="small-label">${account.positions.length}</span></h3>${account.positions.map(position => `<div class="detail-line"><span><strong class="position-symbol">${escapeHTML(position.symbol || 'Posici\u00f3n')}</strong><span class="position-name">${escapeHTML(position.description || '')}</span></span><span class="sensitive">${money(position.market_value, position.currency || account.currency)}<span class="position-name">${hiddenAmounts ? '\u2022\u2022' : escapeHTML(position.quantity ?? position.position ?? '\u2014')} unidades</span></span></div>`).join('')}</div><p class="detail-callout">Las posiciones ya forman parte del saldo de esta cuenta. No se suman de nuevo.</p>` : `<p class="detail-callout">Este es el saldo confirmado a la fecha del estado de cuenta, no un saldo bancario en vivo.</p>`}`;
  } else if (detail.kind === 'connection') {
    const source = snapshot.coverage.find(item => item.source === detail.id);
    const accounts = snapshot.accounts.filter(item => item.source === detail.id);
    const observed = source?.state === 'observed';
    select('#detail-eyebrow').textContent = 'CONEXI\u00d3N';
    container.innerHTML = `<div class="sheet-title" data-source="${escapeHTML(detail.id)}">${entityIcon(detail.id)}<h2 id="detail-title">${escapeHTML(entity(detail.id).name)}</h2></div>${line('Estado', observed ? 'Datos registrados' : 'Validaci\u00f3n pendiente')}${line('Acceso', 'Solo lectura')}${line('Cuentas observadas', String(accounts.length))}<p class="coverage-text">${detail.id === 'binance' ? 'Conector preparado. La conexi\u00f3n real y la cobertura de Spot y Earn est\u00e1n pendientes de validar desde el alojamiento final.' : observed ? 'Los importes conservan la fecha de cada estado de cuenta. Actualizar esta vista no solicita nuevos documentos al proveedor.' : 'Esta fuente a\u00fan no est\u00e1 incorporada al resumen.'}</p>${accounts.map(accountRow).join('')}${!observed ? '<p class="detail-callout">Una fuente pendiente no equivale a un saldo de cero.</p>' : ''}`;
  } else if (detail.kind === 'install') {
    select('#detail-eyebrow').textContent = 'DEX';
    container.innerHTML = `<h2 id="detail-title">${I18n.translate('A\u00f1ade DEX a tu inicio')}</h2><p class="coverage-text">${I18n.translate('Se abre a pantalla completa y funciona sin conexi\u00f3n.')}</p><ol class="install-steps"><li><span>${I18n.translate('Toca Compartir')}</span>${icon('share')}</li><li><span>${I18n.translate('Elige A\u00f1adir a pantalla de inicio')}</span>${icon('square-plus')}</li><li><span>${I18n.translate('Confirma con A\u00f1adir')}</span>${icon('check')}</li></ol>`;
  } else {
    select('#detail-eyebrow').textContent = 'DATOS';
    const fx = snapshot.total_usd.fx;
    container.innerHTML = `<h2 id="detail-title">Datos y tipo de cambio</h2><p class="coverage-text">Los saldos son los de tus \u00faltimos informes, no los de este instante. Cada cuenta conserva su fecha; los movimientos posteriores se ver\u00e1n al recibir un informe nuevo.</p>${snapshot.accounts.map(account => line(`${entity(account.source).name} \u00b7 ${accountTitle(account)}`, escapeHTML(dateLabel(account.as_of, true)))).join('')}<div class="detail-block"><h3>Conversi\u00f3n a d\u00f3lares</h3><p class="coverage-text">Total estimado: convierte colones con una referencia diaria. No es el cambio de compra o venta de tu banco. Incluye las proyecciones de ESPP y asociaci\u00f3n que tengas seleccionadas.</p>${line('Un d\u00f3lar', fx.crc_per_usd ? '\u20a1' + escapeHTML(fx.crc_per_usd) : 'Cambio pendiente')}${fx.updated_at ? line('Referencia del', escapeHTML(new Intl.DateTimeFormat(I18n.locale, {dateStyle: 'long', timeZone: 'America/Costa_Rica'}).format(new Date(fx.updated_at * 1000)))) : ''}</div>${line('Binance', 'Pendiente de incluir')}${line('Deudas', 'Por confirmar')}<p class="detail-callout">El cambio del patrimonio puede incluir aportes, restas y variaciones de moneda; no equivale a rentabilidad de inversiones.</p>`;
  }
  if (detail.kind === 'account') {
    const account = snapshot.accounts.find(item => item.id === detail.id);
    select('.sheet-title').classList.add('wallet-face');
    select('.sheet-title').innerHTML = accountFace(account, true);
    select('#detail-content>.small-label').textContent = 'Saldo del informe';
    select('#detail-content>.subtle').textContent = 'Informe del ' + dateLabel(account.as_of, true);
    const activity = periodMarkup(account);
    if (activity) select('#detail-content>.subtle').insertAdjacentHTML('afterend', activity);
    if (account.source === 'binance') {
      select('#detail-content>.small-label').textContent = I18n.translate('Valor USD');
      select('#detail-content>.subtle').textContent = `${I18n.translate('Captura')} ${dateLabel(account.as_of, true)}`;
      container.querySelector('.detail-block').innerHTML = line('Disponibilidad', I18n.translate('Disponibilidad mixta')) + line('Precio', 'Coinbase') + line('Estado', I18n.translate(snapshot.crypto?.state === 'stale' ? 'Sin actualizar' : 'Registrado'));
    }
    const deduction = snapshot.deductions_by_account[detail.id] || '0';
    if (decimal(deduction) > 0n) container.insertAdjacentHTML('beforeend', `<div class="detail-block"><h3>Tu parte</h3>${line('Dinero excluido', '\u2212' + money(deduction, account.currency))}${line('Saldo menos restas', money(decimalString(decimal(account.balance) - decimal(deduction)), account.currency))}</div>`);
  }
  if (detail.kind === 'connection' && detail.id === 'binance') {
    container.querySelector('.coverage-text').textContent = I18n.translate('Capturas de solo lectura desde tu iPhone. BTC, USDT y USDC en Spot y Simple Earn. Procesamiento diario; otros productos no incluidos.');
    container.insertAdjacentHTML('beforeend', `<p class="subtle">${I18n.translate(snapshot.crypto?.funding_included ? 'Funding incluido en la captura.' : 'Funding pendiente de captura.')}</p>`);
  }
  if (detail.kind === 'payroll' && detail.id === 'espp') container.querySelector('.detail-callout').textContent = 'El 19 de febrero y agosto el acumulado vuelve a cero. Las acciones se reflejan con el siguiente informe de IBKR, sin confirmaciones manuales. Hasta entonces el total puede verse temporalmente menor.';
  if (detail.kind === 'performance') {
    container.querySelector('.detail-callout').textContent = I18n.translate('IBKR: precios del informe, sin ventas previas ni dividendos. Criptoactivos: valor de las posiciones, sin rentabilidad calculada.');
    container.insertAdjacentHTML('beforeend', '<p class="detail-callout">CASH es el efectivo del informe de IBKR, ya incluido en el total de esa cuenta. No se suma otra vez ni tiene precio por acci\u00f3n o ganancia calculada.</p>');
  }
  if (detail.kind === 'coverage') {
    all('#detail-content .detail-line').filter(row => row.firstElementChild.textContent === 'Binance').forEach(row => {
      row.lastElementChild.textContent = I18n.translate(snapshot.crypto?.state === 'current' ? 'Registrado' : snapshot.crypto?.state === 'stale' ? 'Sin actualizar' : 'Pendiente de captura');
    });
  }
  all('#detail-content .position-symbol, #detail-content .position-symbol + .position-name').forEach(node => node.setAttribute('data-no-translate', ''));
  icons();
}
function openDetail(kind, id, source) {
  if (!snapshot) return;
  if (kind === 'benefits' && !snapshot.payroll?.benefits_editable) { showToast(I18n.translate('Actualiza el resumen antes de configurar aportes')); return; }
  if (Portal.enabled && ['salary', 'benefits', 'adjustment', 'planning'].includes(kind)) {
    if (!snapshot.remote_editing?.enabled) { showToast('Edici\u00f3n remota no disponible. Actualiza el resumen.'); return; }
    if (!Portal.canEdit) {
      location.hash = 'ajustes';
      navigate();
      select('#portal-edit-consent').hidden = false;
      select('#portal-edit-consent').open = true;
      select('#portal-edit-consent').scrollIntoView({block: 'nearest'});
      showToast('Autoriza la edici\u00f3n con Google.'); return;
    }
    if (!snapshot.remote_editing.queue_available) { showToast('Edici\u00f3n remota no disponible. Actualiza el resumen.'); return; }
    if (snapshot.remote_editing.requests?.some(item => item.kind === kind && item.state === 'pending')) { showToast('Hay un cambio pendiente. Actualiza antes de editar de nuevo.'); return; }
  }
  if (kind === 'connection' && snapshot.payroll?.configured && ['espp', 'asociacion'].includes(id)) {
    kind = 'payroll'; id = id === 'asociacion' ? 'association' : 'espp';
  }
  currentDetail = {kind, id};
  const dialog = select('#detail');
  const present = () => {
    renderDetail(currentDetail);
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('modal-open');
    dialog.scrollTop = 0;
    select('#detail-close').focus({preventScroll: true});
  };
  const opening = !dialog.open;
  const card = kind === 'account' && source?.closest('#all-accounts') ? source : null;
  const origin = card?.getBoundingClientRect();
  present();
  if (!opening) return;
  DexNative.presentSheet(card, origin);
}
function closeSheet() {
  const dialog = select('#detail');
  if (!dialog.open || dialog.classList.contains('closing')) return;
  DexNative.dismissSheet(() => { if (dialog.open) dialog.close(); });
}
function closeDetail() {
  if (savingAdjustment || savingSalary || DexPlan.saving || DexFire.saving) return false;
  closeSheet();
  return true;
}
const scrollMemory = {};
let currentRoute = '';
function navigate() {
  const target = location.hash.slice(1) || 'resumen';
  const planTitle = DexPlan.route(target);
  const view = planTitle ? 'plan' : ['resumen', 'rendimiento', 'gastos', 'cuentas', 'ajustes'].includes(target) ? target : 'resumen';
  const changed = target !== currentRoute;
  if (changed) scrollMemory[currentRoute] = scrollY;
  all('.view').forEach(section => { section.hidden = section.id !== view; });
  all('.navigation>a').forEach(link => { if (link.dataset.view === (view === 'plan' ? 'resumen' : view)) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
  document.title = `${I18n.translate(planTitle || {resumen: 'Resumen', rendimiento: 'Rendimiento', gastos: 'Gastos', cuentas: 'Cuentas', ajustes: 'Ajustes'}[view])} \u00b7 DEX`;
  all('#app-menu a, #app-menu [data-menu-view]').forEach(link => {
    const selected = (link.dataset.menuView || link.hash.slice(1)) === target;
    if (selected) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  currentRoute = target;
  currentView = view;
  if (view === 'resumen' || view === 'rendimiento') {
    const performance = view === 'rendimiento';
    select(performance ? '#performance-history-slot' : '#summary-history-slot').append(select('[aria-labelledby="history-heading"]'));
    select('.history-metric-label').hidden = !performance;
    historyMetric = performance ? select('#history-metric').value : 'worth';
    select('#history-heading').textContent = performance ? 'Evoluci\u00f3n de ganancias' : 'Evoluci\u00f3n';
    if (snapshot) renderHistory();
  }
  if (changed) {
    select('#main').focus({preventScroll: true});
    const top = scrollMemory[target] || 0;
    window.scrollTo({top, behavior: 'instant'});
    requestAnimationFrame(() => window.scrollTo({top, behavior: 'instant'}));
  }
  DexNative.viewChanged(select('#' + view));
  if (view === 'gastos' && snapshot && changed) DexExpenses.enter();
  loadMarket(); loadAutomation();
}
function validateSnapshot(data) {
  if (data.version !== VERSION || typeof data.demo !== 'boolean' || !Array.isArray(data.accounts) || !Array.isArray(data.coverage) || !data.totals || data.net_worth_complete !== false) throw new Error('Unsupported summary');
  Object.values(data.totals).forEach(decimal);
  if (!Array.isArray(data.adjustments) || typeof data.adjustments_revision !== 'string') throw new Error('Invalid adjustments');
  Object.values(data.adjusted_totals).forEach(decimal);
  Object.values(data.deductions_by_currency).forEach(decimal);
  if (!data.total_usd || !Array.isArray(data.total_usd.items)) throw new Error('Invalid USD total');
  for (const key of ['gross', 'net', 'deductions', 'available_before_deductions']) if (data.total_usd[key] != null) decimal(data.total_usd[key]);
  data.total_usd.items.forEach(item => { if (item.usd_value != null) decimal(item.usd_value); (item.parts || []).forEach(part => decimal(part.usd_value)); });
  if (data.estimated_total_crc != null) decimal(data.estimated_total_crc);
  if (data.payroll?.configured) {
    decimal(data.payroll.monthly_salary);
    Object.values(data.payroll.per_payday).forEach(decimal);
    decimal(data.payroll.espp.estimated_accumulated_crc);
    decimal(data.payroll.association.estimated_total);
  }
  data.accounts.forEach(account => {
    if (!['USD', 'CRC'].includes(account.currency) || !account.id || !/^\d{4}-\d{2}-\d{2}$/.test(account.as_of)) throw new Error('Invalid account');
    decimal(account.balance);
    Object.values(account.components || {}).forEach(decimal);
    (account.positions || []).forEach(position => { decimal(position.market_value); for (const key of ['cost_basis', 'unrealized_pnl']) if (position[key] != null) decimal(position[key]); });
  });
}
async function load(userInitiated = false) {
  if (Portal.enabled && !Portal.connected) return;
  if (pending) return;
  pending = true;
  select('#refresh').disabled = true;
  select('#refresh').classList.add('spinning');
  try {
    let data;
    if (Portal.enabled) data = await Portal.summary();
    else {
      const response = await fetch('/api/summary', {headers: {'X-DEX-Client': 'pwa'}, cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(12000)});
      if (!response.ok) throw new Error('Unavailable');
      data = await response.json();
    }
    validateSnapshot(data);
    if (Portal.enabled) {
      await checkDeviceProfile(data);
      if (!Portal.connected) return;
    }
    if (!snapshot && data.demo && preference('privacy', '') === '') hiddenAmounts = false;
    snapshot = data;
    failedRefresh = false;
    select('#mode-badge').textContent = data.demo ? 'DEMO' : 'LOCAL';
    select('#mode-badge').classList.toggle('demo', data.demo);
    render();
    scheduleDeviceBackup();
    if (userInitiated) showToast(Portal.enabled ? (Portal.cached ? 'Mostrando copia guardada' : 'Resumen publicado actualizado') : 'Resumen local actualizado');
  } catch {
    failedRefresh = true;
    document.body.classList.remove('loading');
    setNotice();
    if (!snapshot) {
      select('#all-accounts').innerHTML = '<p class="empty">Sin datos disponibles.</p>';
    }
  } finally { pending = false; select('#refresh').disabled = false; select('#refresh').classList.remove('spinning'); }
}
function setPrivacy(value) { hiddenAmounts = value; savePreference('privacy', value); markDeviceChange(); renderPrivacy(); render(); icons(); }
document.addEventListener('portal-connected', () => { document.body.classList.add('connected'); load(); loadMarket(); });
document.addEventListener('portal-edit-permission', renderRemoteEdits);
document.addEventListener('portal-disconnected', () => {
  snapshot = null; btcQuote = null; currentDetail = null;
  document.body.classList.remove('connected');
  if (select('#detail').open) select('#detail').close();
  all('.view').forEach(section => { section.hidden = true; });
  select('#history-chart').getContext('2d').clearRect(0, 0, select('#history-chart').width, select('#history-chart').height);
  location.reload();
});
select('#privacy').addEventListener('click', () => setPrivacy(!hiddenAmounts));
select('#language-setting').value = I18n.language;
select('#language-setting').addEventListener('change', event => I18n.setLanguage(event.target.value));
document.addEventListener('languagechange', () => { select('#language-setting').value = I18n.language; render(); navigate(); I18n.refresh(); });
document.addEventListener('dex-theme-change', () => { if (snapshot) renderHistory(); });
globalThis.addEventListener('dex-plan-saved', render);
select('#privacy-setting').addEventListener('change', event => setPrivacy(event.target.checked));
select('#refresh').addEventListener('click', () => load(true));
select('#composition-open').addEventListener('click', () => openDetail('composition'));
select('#performance-sort').addEventListener('change', renderPerformance);
select('[data-performance-info]').addEventListener('click', () => openDetail('performance'));
all('[data-period]').forEach(button => button.addEventListener('click', () => { historyPeriod = button.dataset.period; all('[data-period]').forEach(item => item.setAttribute('aria-pressed', String(item === button))); renderHistory(); }));
select('#history-metric').addEventListener('change', event => { historyMetric = event.target.value; renderHistory(); });
new ResizeObserver(() => { if (snapshot && ['resumen', 'rendimiento'].includes(currentView)) renderHistory(); }).observe(select('.history-section'));
all('[data-currency]').forEach(button => button.addEventListener('click', () => {
  currency = button.dataset.currency;
  savePreference('currency', currency);
  markDeviceChange();
  updateCurrency(); render();
}));
function updateCurrency() { all('[data-currency]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.currency === currency))); select('#default-currency').value = currency; }
select('#default-currency').value = currency;
select('#default-currency').addEventListener('change', event => { currency = event.target.value; savePreference('currency', currency); updateCurrency(); render(); });
all('[data-filter]').forEach(button => button.addEventListener('click', () => { filter = button.dataset.filter; all('[data-filter]').forEach(item => { item.classList.toggle('active', item === button); item.setAttribute('aria-pressed', String(item === button)); }); renderAccounts(); icons(); }));
select('#search').addEventListener('input', () => { renderAccounts(); icons(); });
select('#sort').addEventListener('change', () => { renderAccounts(); icons(); });
select('#sort option[value="date"]').textContent = 'Informe reciente';
document.addEventListener('click', event => {
  const crypto = event.target.closest('[data-crypto]');
  if (crypto) { openDetail('crypto', crypto.dataset.crypto); return; }
  const account = event.target.closest('[data-account]');
  const connection = event.target.closest('[data-connection]');
  const adjustment = event.target.closest('[data-adjustment]');
  const payroll = event.target.closest('[data-payroll]');
  if (payroll) openDetail('payroll', payroll.dataset.payroll);
  else if (event.target.closest('#salary-setting')) openDetail(snapshot.payroll?.payroll_calendar_editable ? 'benefits' : 'salary');
  else if (event.target.closest('#benefits-setting, #benefits-edit')) openDetail('benefits');
  else if (event.target.closest('[data-new-adjustment]')) openDetail('adjustment');
  else if (adjustment) openDetail('adjustment', adjustment.dataset.adjustment);
  else if (account) openDetail('account', account.dataset.account, account);
  else if (connection) openDetail('connection', connection.dataset.connection);
});
select('#coverage-open').addEventListener('click', () => openDetail('coverage'));
select('#perspective-open').addEventListener('click', () => openDetail('perspective'));
select('#allocation-toggle').addEventListener('click', () => {
  allocationExpanded = !allocationExpanded;
  renderDistribution(allocationAccounts);
});
select('#history-chart').addEventListener('pointerdown', chartPointer);
select('#history-chart').addEventListener('pointermove', chartPointer);
for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) select('#history-chart').addEventListener(type, event => { if (event.type !== 'pointerup' || event.pointerType !== 'mouse') endScrub(); });
select('#history-chart').addEventListener('keydown', event => {
  if (!chartModel || hiddenAmounts || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? chartModel.points.length - 1 : chartModel.index + (event.key === 'ArrowLeft' ? -1 : 1);
  selectChartPoint(index);
});
select('#history-chart').addEventListener('focus', () => { if (chartModel) selectChartPoint(chartModel.index); });
select('#detail-close').addEventListener('click', closeDetail);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && select('#detail').open) { event.preventDefault(); closeDetail(); }
});
select('#detail').addEventListener('click', event => { const bounds = event.currentTarget.getBoundingClientRect(); if (event.target === event.currentTarget && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) closeDetail(); });
select('#detail').addEventListener('close', () => {
  if (select('#detail').open) return;
  currentDetail = null;
  document.body.classList.remove('modal-open');
});
select('#detail').addEventListener('cancel', event => { event.preventDefault(); closeDetail(); });
select('#motion-setting').checked = preference('motion', 'false') === 'true';
document.body.classList.toggle('reduce-motion', select('#motion-setting').checked);
select('#motion-setting').addEventListener('change', event => { document.body.classList.toggle('reduce-motion', event.target.checked); savePreference('motion', event.target.checked); });
document.addEventListener('visibilitychange', () => { if (document.hidden && snapshot && !snapshot.demo && preference('privacy', 'true') === 'true') { hiddenAmounts = true; render(); } });
function automaticRefresh() { if (!document.hidden && !select('#detail').open && !savingAdjustment && !savingSalary) load(); }
document.addEventListener('visibilitychange', automaticRefresh);
setInterval(automaticRefresh, 60000);
setInterval(() => { loadMarket(); loadAutomation(); }, 60000);
window.addEventListener('hashchange', () => {
  const next = location.hash.slice(1) || 'resumen';
  if (next !== currentRoute) DexNative.transition(navigate);
  else navigate();
});
window.addEventListener('online', () => {
  const notice = select('#banner');
  notice.hidden = false;
  notice.dataset.state = 'reconnecting';
  notice.textContent = I18n.translate('Reconectando\u2026');
  load().finally(setNotice);
});
window.addEventListener('offline', setNotice);
all('[data-version]').forEach(node => { node.textContent = select('meta[name="dex-build"]').content; });
updateCurrency(); renderPrivacy(); navigate(); icons(); I18n.refresh(); load();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').then(registration => DexNative.watch(registration)).catch(() => {});