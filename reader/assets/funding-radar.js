// Live funding radar from Hyperliquid's public predictedFundings endpoint.
// Read-only: no keys, no orders. Binance figures are a reference only.
const API = "https://api.hyperliquid.xyz/info";
const pct = (x) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(1) + "%";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const EXAMPLE = [
  { coin: "BTC", hl: 10.9, bin: 8.4 }, { coin: "ETH", hl: 13.1, bin: 9.9 }, { coin: "SOL", hl: -6.2, bin: -2.1 },
  { coin: "HYPE", hl: 21.6, bin: 14.0 }, { coin: "HBAR", hl: 9.4, bin: 6.3 }, { coin: "DOGE", hl: 15.8, bin: 11.0 },
];

function yearly(entry) {
  if (!entry || entry.fundingRate == null) return null;
  const hours = Number(entry.fundingIntervalHours) || 8;
  const rate = Number(entry.fundingRate);
  return Number.isFinite(rate) ? (rate / hours) * 24 * 365 * 100 : null;
}

export async function fetchFundingRows() {
  const response = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "predictedFundings" }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const rows = [];
  for (const [coin, venues] of await response.json()) {
    const map = Object.fromEntries((venues || []).filter(Boolean));
    const hl = yearly(map.HlPerp);
    // Skip delisted or illiquid markets whose predicted rate is an outlier.
    if (hl != null && Math.abs(hl) <= 400) rows.push({ coin, hl, bin: yearly(map.BinPerp) });
  }
  if (!rows.length) throw new Error("empty");
  return rows;
}

export function mountFundingRadar(el, { limit = 8, controls = false } = {}) {
  let rows = [], live = false, timer = 0, stopped = false;
  const state = { query: "", min: 0, sort: "abs", notional: 1000 };
  el.classList.add("pw-radar");
  el.innerHTML =
    '<div class="pw-radar-head"><span class="pw-dot"></span><b data-status>Connecting to Hyperliquid…</b><time data-time></time>' +
    (controls ? '<button type="button" data-refresh class="pw-radar-refresh">Refresh</button>' : "") + "</div>" +
    (controls
      ? '<div class="pw-radar-controls">' +
        '<label>Coin<input data-q type="search" placeholder="BTC, ETH…" autocomplete="off"></label>' +
        '<label>Minimum yearly rate<select data-min><option value="0">Any</option><option value="5">5%+</option><option value="10">10%+</option><option value="20">20%+</option><option value="50">50%+</option></select></label>' +
        '<label>Sort<select data-sort><option value="abs">Biggest rate</option><option value="gap">Biggest gap vs Binance</option><option value="coin">Coin A–Z</option></select></label>' +
        '<label>Position size · USD<input data-notional type="number" min="10" max="10000000" step="10" value="1000" inputmode="decimal"></label>' +
        "</div>"
      : "") +
    '<div class="pw-radar-rows" data-rows role="table" aria-label="Funding rates by coin">' +
    '<div class="pw-radar-row pw-skeleton" role="row"></div>'.repeat(Math.min(limit, 6)) +
    "</div>" +
    '<p class="pw-fine">Gross yearly rates before fees and before the hedge leg’s own funding. Rates change every hour. Binance is used only as a reference; PerpWake does not trade there.</p>';
  const $ = (s) => el.querySelector(s);

  function view() {
    let list = rows.filter((r) => r.coin.toLowerCase().includes(state.query) && Math.abs(r.hl) >= state.min);
    if (state.sort === "gap") list.sort((a, b) => Math.abs(b.hl - (b.bin ?? b.hl)) - Math.abs(a.hl - (a.bin ?? a.hl)));
    else if (state.sort === "coin") list.sort((a, b) => a.coin.localeCompare(b.coin));
    else list.sort((a, b) => Math.abs(b.hl) - Math.abs(a.hl));
    if (!controls) {
      const majors = new Set(["BTC", "ETH", "SOL", "HYPE", "HBAR"]);
      const top = list.filter((r) => r.bin != null).slice(0, Math.max(1, limit - 3));
      list = [...top, ...list.filter((r) => majors.has(r.coin) && !top.includes(r))].slice(0, limit);
    } else list = list.slice(0, limit);
    return list;
  }

  function render() {
    const list = view();
    const max = Math.max(...list.map((r) => Math.abs(r.hl)), 1);
    const income = controls ? '<span role="columnheader" class="num">Per day</span>' : "";
    $("[data-rows]").innerHTML = list.length
      ? '<div class="pw-radar-row pw-head' + (controls ? " pw-wide" : "") + '" role="row"><span role="columnheader">Coin</span><span role="columnheader">Hyperliquid funding · yearly</span><span role="columnheader" class="num">Hyperliquid</span><span role="columnheader" class="num">Binance ref</span><span role="columnheader">Agent side</span>' + income + "</div>" +
        list.map((r) =>
          `<div class="pw-radar-row${controls ? " pw-wide" : ""}" role="row"><b role="cell">${esc(r.coin)}</b><span role="cell" class="pw-radar-bar"><i class="${r.hl < 0 ? "neg" : ""}" data-w="${(Math.abs(r.hl) / max) * 100}"></i></span><span role="cell" class="num ${r.hl < 0 ? "neg" : "pos"}">${pct(r.hl)}</span><span role="cell" class="num">${r.bin == null ? "—" : pct(r.bin)}</span><span role="cell" class="side">${r.hl >= 0 ? "Short · hedged" : "Long · hedged"}</span>` +
          (controls ? `<span role="cell" class="num">${usd.format((state.notional * Math.abs(r.hl)) / 100 / 365)}</span>` : "") + "</div>"
        ).join("")
      : '<p class="pw-empty">No coins match these filters. Lower the minimum rate or clear the search.</p>';
    requestAnimationFrame(() => el.querySelectorAll("i[data-w]").forEach((i) => { i.style.width = i.dataset.w + "%"; }));
    $("[data-status]").textContent = live ? "Live · Hyperliquid predicted funding" : "Example rates · live feed unavailable";
    $("[data-time]").textContent = live ? "Updated " + new Date().toISOString().slice(11, 16) + " UTC" : "";
    window.dispatchEvent(new CustomEvent("fundingradar", { detail: { rows: list, live } }));
  }

  async function load() {
    if (stopped) return;
    try {
      rows = await fetchFundingRows();
      live = true;
    } catch {
      if (!rows.length) { rows = EXAMPLE.slice(); live = false; }
    }
    if (!stopped) render();
  }

  if (controls) {
    $("[data-q]").addEventListener("input", (e) => { state.query = e.target.value.trim().toLowerCase(); render(); });
    $("[data-min]").addEventListener("change", (e) => { state.min = Number(e.target.value); render(); });
    $("[data-sort]").addEventListener("change", (e) => { state.sort = e.target.value; render(); });
    $("[data-notional]").addEventListener("input", (e) => { const n = Number(e.target.value); state.notional = n > 0 ? n : 0; render(); });
    $("[data-refresh]").addEventListener("click", load);
  }
  load();
  timer = setInterval(() => { if (!document.hidden) load(); }, 60000);
  return () => { stopped = true; clearInterval(timer); };
}
