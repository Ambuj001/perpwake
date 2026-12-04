import { canonical } from '../src/canonical.js';

const el = id => document.getElementById(id);
const integer = new Intl.NumberFormat('en');
const utc = ms => new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
const digestText = /^[0-9a-f]{64}$/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const count = (rows, field) => Object.values(rows).reduce((n, m) => n + m[field], 0);
function element(tag, value) { const item = document.createElement(tag); item.textContent = value; return item; }
function tokenAmount(atomic, decimals) {
  const digits = atomic.padStart(decimals + 1, '0');
  if (!decimals) return digits;
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return digits.slice(0, -decimals) + (fraction ? '.' + fraction : '');
}
function showMarket(report, audit, market) {
  const details = el('marketEvidence');
  const paper = audit.sponsored[market], control = audit.control.markets[market];
  const reference = report.uniswap[market];
  details.replaceChildren();
  const add = (label, value) => details.append(element('dt', label), element('dd', value));
  for (const button of el('markets').querySelectorAll('button[data-market]')) {
    button.setAttribute('aria-pressed', String(button.dataset.market === market));
  }
  const distribution = el('distribution');
  distribution.replaceChildren();
  const reasons = [
    ['Missing or stale', control.reasons.MISSING_OR_STALE_BOOK ?? 0, 'stale'],
    ['Basis warm-up', control.reasons.BASIS_WARMUP ?? 0, 'warm'],
    ['Below costs', control.reasons.EDGE_BELOW_COSTS ?? 0, 'cost'],
  ];
  const other = control.ticks - reasons.reduce((total, [, value]) => total + value, 0);
  if (other > 0) reasons.push(['Other ticks', other, 'other']);
  const chart = element('div','');
  chart.className = 'distribution-bar';
  chart.setAttribute('aria-hidden','true');
  const legend = document.createElement('ul');
  for (const [label, value, tone] of reasons) {
    const segment = element('i','');
    segment.className = tone;
    segment.style.width = (control.ticks ? value * 100 / control.ticks : 0) + '%';
    chart.append(segment);
    const item = document.createElement('li');
    const key = element('i',''); key.className = tone;
    item.append(key, element('span',label), element('strong',integer.format(value)));
    legend.append(item);
  }
  distribution.append(chart,legend);
  add('Paper execution', integer.format(paper.entryFills) + ' entry fills · ' + paper.openQty + ' units open at close');
  if (reference.status !== 'ok') {
    add('Uniswap spot quotes', 'Unavailable in this recording');
    return;
  }
  for (const [i, quote] of reference.sizes.entries()) {
    add('Spot quote ' + (i + 1), tokenAmount(quote.inAtomic, reference.base.decimals) + ' ' + reference.base.symbol +
      ' → ' + tokenAmount(quote.outAtomic, reference.quote.decimals) + ' ' + reference.quote.symbol);
  }
  add('Additional depth loss', reference.impactBps + ' bp at the larger size (rounded up)');
  add('Quote source', 'Uniswap v3 · chain ' + reference.block.chainId + ' · block ' + reference.block.number);
}
async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
}
async function getBytes(url) {
  const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Unavailable file');
  return response.arrayBuffer();
}
async function checkedFile(url, expected) {
  const bytes = await getBytes(url);
  if (await digest(bytes) !== expected) throw new Error('File integrity check failed');
  return JSON.parse(textDecoder.decode(bytes));
}
let sessions = [], sequence = 0;
async function show(id) {
  const version = ++sequence;
  el('report').hidden = true;
  el('status').textContent = 'Checking report and audit files…';
  try {
    const entry = sessions.find(s => s.id === id);
    if (!entry || !digestText.test(id)) throw new Error('Unknown session');
    const base = './data/' + id + '/';
    const [envelope, audit] = await Promise.all([checkedFile(base+'report.json',entry.reportFileSha256), checkedFile(base+'audit.json',entry.auditFileSha256)]);
    const { report, commitment } = envelope;
    if (await digest(textEncoder.encode(JSON.stringify(canonical(report)))) !== id || commitment.sha256 !== id ||
        audit.reportSha256 !== id || audit.inputSha256 !== report.replay.inputSha256 || audit.liveJournalSha256 !== report.replay.journalSha256 ||
        audit.firstMs !== entry.firstMs || audit.lastMs !== entry.lastMs || audit.packets !== report.replay.rows ||
        audit.status !== 'JOURNAL_REPRODUCED' || audit.execution !== 'PAPER') throw new Error('Session mismatch');
    if (version !== sequence) return;
    const stats = el('stats');
    stats.replaceChildren();
    const marketCount = Object.keys(audit.sponsored).length;
    for (const [label, value] of [['Market packets', integer.format(audit.packets)], ['Markets observed', String(marketCount)], ['Paper entries', String(count(audit.sponsored,'entryFills'))]]) {
      const tile = document.createElement('div');
      const caption = element('span',label); caption.className='label';
      const metric = element('strong',value); metric.className='metric'; tile.append(caption,metric); stats.append(tile);
    }
    const tbody = el('markets'); tbody.replaceChildren();
    for (const market of Object.keys(audit.sponsored).sort()) {
      const { ticks, entryFills } = audit.sponsored[market], q = audit.quality[market], reference = report.uniswap[market];
      const fresh = ticks ? q.allThreeFreshTicks * 100 / ticks : null;
      const row = document.createElement('tr'), name = element('th',''); name.scope='row';
      const inspect = element('button',market);
      inspect.type = 'button'; inspect.dataset.market = market;
      inspect.setAttribute('aria-controls','marketEvidence');
      inspect.addEventListener('click', () => {
        el('market').value = market;
        showMarket(report, audit, market);
        el('detailHeading').focus();
      });
      name.append(inspect);
      const coverage = element('td', fresh === null ? 'Unavailable' : fresh.toFixed(1)+'%');
      if (fresh !== null) {
        const bar = element('span',''); bar.className='bar'; bar.setAttribute('aria-hidden','true');
        const fill = element('i',''); fill.style.width = fresh+'%'; bar.append(fill); coverage.prepend(bar);
      }
      row.append(name,coverage,element('td', reference.status==='ok'? integer.format(reference.impactBps)+' bp':'Unavailable'),
        element('td',String(entryFills)),element('td',String(audit.control.markets[market].entryFills)));
      tbody.append(row);
    }
    const t = report.treasury;
    const marketSelect = el('market'), previous = marketSelect.value;
    const names = Object.keys(audit.sponsored).sort();
    marketSelect.replaceChildren(...names.map(name => element('option', name)));
    marketSelect.value = names.includes(previous) ? previous : names[0];
    marketSelect.onchange = () => showMarket(report, audit, marketSelect.value);
    showMarket(report, audit, marketSelect.value);
    el('treasury').textContent = t.reason==='ACCOUNT_REQUIRED' ? 'New paper entries were held because the Hedera testnet operating account was unset.'
       : t.reason==='NATIVE_RESERVE_SUFFICIENT' ? 'The Hedera account held enough HBAR to cover its operating reserve. The agent kept the reserve in place.'
      : 'Hedera reserve decision: '+t.action+(t.reason?' · '+t.reason:'')+'.';
    const below = Object.values(audit.control.markets).reduce((n,v)=>n+(v.reasons.EDGE_BELOW_COSTS??0),0);
    el('control').textContent = 'With sponsor checks disabled, '+integer.format(below)+' evaluations fell below modeled trading costs. The control proposed '+integer.format(count(audit.control.markets,'proposed'))+' entries.';
    const dl=el('proof'); dl.replaceChildren();
    for (const [label,value] of [['Observed interval',utc(audit.firstMs)+' — '+utc(audit.lastMs)],['Report digest',id],['Raw capture digest',audit.inputSha256],['Live journal digest',audit.liveJournalSha256],['Hedera publication at capture', report.anchor.status==='LOCAL_ONLY'?'Local report only':report.anchor.status]]) {
      dl.append(element('dt',label),element('dd',value));
    }
    el('rawReport').href=base+'report.json'; el('rawAudit').href=base+'audit.json';
    const url = new URL(location.href); url.searchParams.set('session',id); el('permalink').href=url.href;
    history.replaceState(null,'',url); el('session').value=id; el('report').hidden=false;
    if (location.hash === '#evidence') el('evidence').open = true;
    el('status').textContent='Recorded '+utc(audit.firstMs)+' · Paper execution · Report and audit hashes checked';
  } catch {
    if (version === sequence) el('status').textContent='This session could not be verified. Select another recording or reload to retry.';
  }
}
el('session').addEventListener('change', e=>show(e.target.value));
try {
  const manifest=JSON.parse(textDecoder.decode(await getBytes('./data/sessions.json')));
  if (manifest.schema!=='perpwake.reader/1' || !Array.isArray(manifest.sessions) || !manifest.sessions.length ||
      !manifest.sessions.every(s=>digestText.test(s.id) && digestText.test(s.reportFileSha256) && digestText.test(s.auditFileSha256) && Number.isSafeInteger(s.firstMs))) throw new Error();
  sessions=manifest.sessions;
  for (const s of sessions) {const option=element('option',utc(s.firstMs));option.value=s.id;el('session').append(option);}
  el('session').disabled=false;
  await show(new URL(location.href).searchParams.get('session') ?? sessions[0].id);
} catch { el('status').textContent='Session index unavailable. Reload to retry.'; }
