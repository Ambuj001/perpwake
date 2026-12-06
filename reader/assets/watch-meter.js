const byId = id => document.getElementById(id);
const venue = key => ({spot: 'SaucerSwap', hyper: 'Hyperliquid', lighter: 'Lighter'}[key] || key);
const reasons = {
  BELOW_5_BPS: 'Below the 5 bp carry threshold',
  INSUFFICIENT_PERSISTENCE: 'Funding advantage was too intermittent',
  ABOVE_TRADE_CAP: 'Exceeds the allocation limit',
  STALE_OR_UNTIMED_BOOK: 'Book outside the freshness window',
  INSUFFICIENT_VERIFIED_DEPTH: 'Insufficient verified depth',
  STALE_SPOT_BLOCK: 'Stale Hedera block',
  LIGHTER_VENUE_TIMESTAMP_UNAVAILABLE: 'Lighter book has no venue timestamp',
  ACCOUNT_COSTS_UNVERIFIED: 'Account fees unverified'
};

const dollars = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', minimumFractionDigits:4, maximumFractionDigits:4});
function breakdown(carry, sample, format) {
  const rows = carry ? sample?.estimates || [] : sample?.peak ? [sample.peak] : [];
  byId('watchDetail').hidden = !rows.length;
  byId('watchBasis').textContent = carry ? 'HBAR size' : 'Session best';
  byId('watchRows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    const values = carry
      ? [row.sizeHBAR.toLocaleString(), row.carry48h, row.costs, row.net]
      : [row.venue + ' / ' + row.peer, row.gross, row.cost, row.net];
    for (const [index, value] of values.entries()) {
      const td = document.createElement(index ? 'td' : 'th');
      if (!index) td.scope = 'row';
      td.textContent = index ? format(value) : value;
      tr.append(td);
    }
    return tr;
  }));
  byId('watchNote').textContent = carry
    ? 'Best route per size. Projection uses 24 hourly settlements. Sizes above $250 are research only.'
    : 'Best observed paired gap. Net includes round-trip fees, spreads, slippage and a funding allowance.';
}

export function initWatchMeter({connection, request}) {
  const select = byId('watchStrategy'), toggle = byId('watchToggle');
  const panel = byId('strategyDesk');
  let generation = 0, previousConnection, state, pending = false;
  const write = (id, value) => { byId(id).textContent = value; };
  function render(message) {
    const carry = select.value === 'carry', value = state?.latest, best = value?.best;
    const net = n => Number.isFinite(n) ? (carry ? dollars.format(n) : n.toFixed(2) + ' bp') : '—';
    const paired = Boolean(connection());
    byId('pairCode').closest('[data-profile]').dataset.paired = String(paired);
    byId('watchPairLink').hidden = paired;
    breakdown(carry, value, net);
    write('watchLabel', carry ? 'Estimated 48-hour net' : 'Estimated round-trip net');
    write('watchNet', net(best?.net));
    write('watchVerdict', message || (!paired ? 'Pair your terminal' : !state ? 'Checking' : !state.running ? (state.id ? 'Stopped' : 'Ready') :
      (value?.decision || 'Collecting quotes')));
    write('watchRoute', !best ? '—' : carry ? venue(best.long) + ' / ' + venue(best.short) + ' · ' + best.sizeHBAR.toLocaleString() + ' HBAR' : best.venue + ' / ' + best.peer + ' · $50');
    write('watchCost', net(carry ? best?.costs : best?.cost));
    write('watchTime', value?.quoteTime ? new Date(value.quoteTime).toLocaleTimeString() : '—');
    write('watchCount', state ? String(state.records) : '—');
    byId('watchTrades').hidden = carry;
    write('watchCloses', value?.closes ?? '—');
    write('watchReason', state?.error || (best?.reasons ? best.reasons.map(key => reasons[key] || key).join(' · ') : value?.reason || ''));
    toggle.textContent = state?.running ? 'Stop shadow watch' : 'Start shadow watch';
    toggle.disabled = !paired || pending || !state;
  }
  async function load(action = 'status') {
    const strategy = select.value, token = connection(), version = ++generation;
    if (!token) { pending = false; state = null; render(); return; }
    pending = true;
    if (action !== 'status') render(action === 'start' ? 'Starting…' : 'Stopping…');
    try {
      const result = await request(action, token, strategy);
      if (version !== generation || token !== connection()) return;
      state = result;
      pending = false;
      render();
    } catch (error) {
      if (version !== generation || token !== connection()) return;
      pending = false;
      state = null;
      render('Connection unavailable');
      write('watchReason', error.message);
    }
  }
  function refresh() {
    if (previousConnection !== connection()) {
      previousConnection = connection();
      state = null;
      render();
      void load();
    }
  }
  byId('watchPairLink').onclick = () => document.querySelector('#profileTabs [data-view="watch"]').click();
  select.onchange = () => { state = null; render(); void load(); };
  toggle.onclick = () => { if (!pending && state) void load(state.running ? 'stop' : 'start'); };
  setInterval(() => {
    if (!pending && !document.hidden && panel.getClientRects().length && connection()) void load();
  }, 4000);
  refresh();
  return refresh;
}
